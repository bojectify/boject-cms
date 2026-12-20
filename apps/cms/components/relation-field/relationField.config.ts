import { testIdModifier, testIds } from '~/utils/test-config/testConfig.utils';

export const QA_RELATION_FIELD = {
  ...testIds('RELATION_FIELD', {
    ADD_BTN: 'add-btn',
  }),
  // One field among several, keyed by field identifier, e.g. FIELD('author').
  FIELD: testIdModifier('RELATION_FIELD', 'field').id,
};
