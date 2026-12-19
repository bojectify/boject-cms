import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { parse } from 'graphql';
import { createSchema, createYoga } from 'graphql-yoga';
import type { H3Event } from 'h3';
import {
  DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST,
  getGraphqlComplexityMaxCost,
  isGraphqlComplexityLogOnly,
  complexityYogaPlugin,
} from './graphqlComplexity';

describe('getGraphqlComplexityMaxCost', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('returns the default when env var is unset', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_MAX_COST', '');
    expect(getGraphqlComplexityMaxCost()).toBe(
      DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST
    );
  });

  it('returns the parsed value when env var is a positive number', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_MAX_COST', '500');
    expect(getGraphqlComplexityMaxCost()).toBe(500);
  });

  it('falls back to default on non-numeric env var', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_MAX_COST', 'abc');
    expect(getGraphqlComplexityMaxCost()).toBe(
      DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST
    );
  });

  it('falls back to default on zero', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_MAX_COST', '0');
    expect(getGraphqlComplexityMaxCost()).toBe(
      DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST
    );
  });

  it('falls back to default on negative number', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_MAX_COST', '-1');
    expect(getGraphqlComplexityMaxCost()).toBe(
      DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST
    );
  });
});

describe('isGraphqlComplexityLogOnly', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('returns false when env var is unset', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY', '');
    expect(isGraphqlComplexityLogOnly()).toBe(false);
  });

  it('returns true on "true"', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY', 'true');
    expect(isGraphqlComplexityLogOnly()).toBe(true);
  });

  it('returns true on "1"', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY', '1');
    expect(isGraphqlComplexityLogOnly()).toBe(true);
  });

  it('returns false on any other value', () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY', 'no');
    expect(isGraphqlComplexityLogOnly()).toBe(false);
  });
});

const itemsResolver = vi.fn(() => []);

const schema = createSchema({
  typeDefs: /* GraphQL */ `
    type Query {
      hello: String
      echo(text: String!): String
      items: [Item!]
    }
    type Item {
      name: String
      items: [Item!]
    }
  `,
  resolvers: {
    Query: {
      hello: () => 'world',
      echo: (_parent: unknown, args: { text: string }) => args.text,
      items: itemsResolver,
    },
  },
});

// Each list level multiplies by 10: ((1*10+1)*10+1)*10+1 = 1111, over the
// default cap of 1000.
const OVER_CAP_SELECTION = 'items { items { items { name } } }';

type MockEvent = {
  headers: Map<string, string>;
  event: H3Event;
};

function makeMockEvent(): MockEvent {
  const headers = new Map<string, string>();
  const event = {
    node: {
      req: { headers: {} },
      res: {
        headersSent: false,
        setHeader(name: string, value: string | number | string[]) {
          headers.set(name.toLowerCase(), String(value));
        },
        getHeader(name: string) {
          return headers.get(name.toLowerCase());
        },
      },
    },
    context: {},
  } as H3Event;
  return { headers, event };
}

interface GqlBody {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message: string; extensions?: Record<string, unknown> }>;
  extensions?: Record<string, unknown>;
}

/** A fresh Yoga server per call, so each test starts with empty caches. */
function makeClient() {
  const yoga = createYoga<{ event: H3Event }>({
    schema,
    logging: false,
    plugins: [complexityYogaPlugin],
  });
  return async (body: {
    query: string;
    variables?: Record<string, unknown>;
    operationName?: string;
  }) => {
    const { event, headers } = makeMockEvent();
    const res = await yoga.fetch(
      'http://localhost/graphql',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      { event }
    );
    return { body: (await res.json()) as GqlBody, headers };
  };
}

describe('complexityYogaPlugin', () => {
  // Pin both settings: a developer's environment may raise the cap.
  beforeEach(() => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_MAX_COST', '');
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    itemsResolver.mockClear();
  });

  it('reports the cost in extensions.queryCost and the X-Query-Cost header', async () => {
    const { body, headers } = await makeClient()({ query: '{ hello }' });

    expect(body.data).toEqual({ hello: 'world' });
    expect(headers.get('x-query-cost')).toBe('1');
    expect(body.extensions?.queryCost).toEqual({
      cost: 1,
      cap: DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST,
    });
  });

  it('rejects an over-cap query without running its resolvers', async () => {
    const { body } = await makeClient()({
      query: `{ ${OVER_CAP_SELECTION} }`,
    });

    expect(body.errors?.[0]?.extensions).toMatchObject({
      code: 'QUERY_TOO_COMPLEX',
      score: 1111,
      cap: DEFAULT_GRAPHQL_COMPLEXITY_MAX_COST,
    });
    expect(itemsResolver).not.toHaveBeenCalled();
  });

  it('logs and permits an over-cap query in log-only mode', async () => {
    vi.stubEnv('BOJECT_GRAPHQL_COMPLEXITY_LOG_ONLY', 'true');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { body } = await makeClient()({
      query: `{ ${OVER_CAP_SELECTION} }`,
    });

    expect(body.errors).toBeUndefined();
    expect(body.data).toEqual({ items: [] });
    expect(warn).toHaveBeenCalledOnce();
  });

  it('accepts a query whose required variable is supplied', async () => {
    const { body } = await makeClient()({
      query: 'query ($text: String!) { echo(text: $text) }',
      variables: { text: 'hi' },
    });

    expect(body.errors).toBeUndefined();
    expect(body.data).toEqual({ echo: 'hi' });
  });

  it('does not reuse a missing-variable error for the next valid request', async () => {
    const send = makeClient();
    const query = 'query ($text: String!) { echo(text: $text) }';

    const missing = await send({ query });
    expect(missing.body.errors?.[0]?.message).toContain('"$text"');

    const valid = await send({ query, variables: { text: 'hi' } });
    expect(valid.body.errors).toBeUndefined();
    expect(valid.body.data).toEqual({ echo: 'hi' });
  });

  it('scores the operation selected by operationName, not the first one', async () => {
    const send = makeClient();
    const query = `query Cheap { hello } query Big { ${OVER_CAP_SELECTION} }`;

    const big = await send({ query, operationName: 'Big' });
    expect(big.body.errors?.[0]?.extensions?.code).toBe('QUERY_TOO_COMPLEX');

    const cheap = await send({ query, operationName: 'Cheap' });
    expect(cheap.body.errors).toBeUndefined();
    expect(cheap.body.extensions?.queryCost).toMatchObject({ cost: 1 });
  });

  it('leaves streamed results untouched', () => {
    const setResult = vi.fn();
    // eslint-disable-next-line no-restricted-syntax -- Yoga TypedExecutionArgs requires params/request/waitUntil the mock omits
    const args = {
      document: parse('{ hello }'),
      contextValue: { event: makeMockEvent().event },
      schema,
    } as unknown as Parameters<
      NonNullable<typeof complexityYogaPlugin.onExecute>
    >[0]['args'];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onExec = complexityYogaPlugin.onExecute!({ args } as any);
    (onExec as { onExecuteDone: (a: unknown) => void }).onExecuteDone({
      result: (async function* () {
        yield { data: {} };
      })(),
      setResult,
    });

    expect(setResult).not.toHaveBeenCalled();
  });
});
