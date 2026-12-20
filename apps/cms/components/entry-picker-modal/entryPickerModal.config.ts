import { testIdModifier, testIds } from '~/utils/test-config/testConfig.utils';

export const QA_ENTRY_PICKER_MODAL = {
  ...testIds('ENTRY_PICKER_MODAL', {
    SEARCH: 'search',
    SAVE_BTN: 'save-btn',
  }),
  OPTION: testIdModifier('ENTRY_PICKER_MODAL', 'option').index,
};
