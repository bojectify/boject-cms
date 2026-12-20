import { testIdModifier, testIds } from '~/utils/test-config/testConfig.utils';

export const QA_CONTENT_EDITOR = {
  ...testIds('CONTENT_EDITOR'),
  // Text and textarea inputs, keyed by field identifier, e.g. INPUT('title').
  INPUT: testIdModifier('CONTENT_EDITOR', 'input').id,
};
