import type { Plugin } from 'graphql-yoga';
import { isAsyncIterable } from 'graphql-yoga';
import type { ExecutionArgs } from 'graphql';
import { setResponseHeader } from 'h3';
import { getOperationAST, GraphQLError, Kind } from 'graphql';
import { complexityFromQuery } from '@pothos/plugin-complexity';
import { injectExtension } from './yogaExtensions';
import type { YogaServerContext } from './yogaContext';

/**
 * Default per-query complexity cap. Chosen from the 2026-04-28 perf
 * report scenario 1B: bare / filtered / relation shapes all sustained
 * p99 ≤ 9ms at 2000 RPS on the reference hardware. 1000 gives ~10×
 * headroom over the heaviest measured shape under the default weights
 * (relation, first:100 with the schema's defaultListMultiplier of 20 →
 * cost roughly 160). Operators recalibrate from their own hardware via
 * `boject perf` — see CLAUDE.md.
 *
 * Lowering this is a breaking change to the public GraphQL API;
 * raising via env var is safe, lowering needs consumer coordination.
 */
export const DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST = 1000;

/**
 * Resolve the configured GraphQL complexity cap. Defaults to
 * DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST when
 * BOJECT_GRAPHQL_COMPLEXITY_MAX_COST is unset, empty, or not a positive
 * finite number. Silent fallback so an operator typo can't crash the
 * server — mirrors the GRAPHQL_RATE_LIMIT_RPS / WEBHOOK_DNS_TIMEOUT_MS
 * pattern elsewhere in the codebase.
 */
export function getGraphqlComplexityMaxCost(): number {
  const raw = process.env.BOJECT_GRAPHQL_COMPLEXITY_MAX_COST;
  if (!raw) return DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST;
  }
  return parsed;
}

/**
 * Whether log-only / shadow mode is active. When true, over-cap
 * queries are computed and logged but still executed — the safe
 * rollout path when adopting or lowering the cap.
 */
export function isGraphqlComplexityLogOnly(): boolean {
  const raw = process.env.BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY;
  return raw === 'true' || raw === '1';
}

/**
 * Cost of the operation being executed, or `null` when the document doesn't
 * contain it (execution reports that error itself).
 *
 * `complexityFromQuery` only scores the first operation in a document, so the
 * others are dropped first. Otherwise a cheap first operation would hide an
 * expensive one selected with `operationName`.
 *
 * Throws a `GraphQLError` when the variables don't match their definitions.
 */
function getOperationCost(args: ExecutionArgs): number | null {
  const operation = getOperationAST(args.document, args.operationName);
  if (!operation) return null;
  const document = {
    ...args.document,
    definitions: args.document.definitions.filter(
      (def) => def === operation || def.kind === Kind.FRAGMENT_DEFINITION
    ),
  };
  return complexityFromQuery(document, {
    schema: args.schema,
    variables: args.variableValues ?? {},
  }).complexity;
}

/**
 * Yoga plugin that computes the operation's complexity. Over-cap queries
 * either reject with a `QUERY_TOO_COMPLEX` GraphQL error (default) or are
 * logged and permitted when `BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY=true`.
 *
 * Runs at the start of the execute phase, so rejected queries never touch
 * resolvers. It must not move to a validation rule: Yoga caches validation
 * results by document, but the cost check depends on the request's variables,
 * so one request's result would be reused for another.
 *
 * Register it before any plugin that can serve a stored result.
 */
export const complexityYogaPlugin: Plugin = {
  onExecute({ args, setResultAndStopExecution }) {
    let cost: number | null;
    try {
      cost = getOperationCost(args);
    } catch (err) {
      if (!(err instanceof GraphQLError)) throw err;
      setResultAndStopExecution({ errors: [err] });
      return;
    }
    if (cost === null) return;

    const cap = getGraphqlComplexityMaxCost();
    if (cost > cap) {
      if (!isGraphqlComplexityLogOnly()) {
        setResultAndStopExecution({
          errors: [
            new GraphQLError(
              `Query exceeds complexity cap (score: ${cost}, cap: ${cap}). Reduce nesting, page size, or relation traversal.`,
              { extensions: { code: 'QUERY_TOO_COMPLEX', score: cost, cap } }
            ),
          ],
        });
        return;
      }
      console.warn(
        `[graphql-complexity] over-cap query permitted (log-only): score=${cost}, cap=${cap}`
      );
    }

    return {
      onExecuteDone({ result, setResult }) {
        if (!result || isAsyncIterable(result)) return;
        const ctx = args.contextValue as Partial<YogaServerContext>;
        if (ctx.event) {
          setResponseHeader(ctx.event, 'X-Query-Cost', cost);
        }
        injectExtension(result, setResult, 'queryCost', { cost, cap });
      },
    };
  },
};
