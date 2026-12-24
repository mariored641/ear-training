import React from 'react';
import { useTranslation } from 'react-i18next';
import { persistLanguage } from '../../i18n';
import { setTheme, useTheme } from '../../theme';
import './LanguageSwitcher.css';

/** Display preferences, one pill in the corner of every page: light / dark wood, and language. */
const LanguageSwitcher = () => {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const nextTheme = theme === 'light' ? 'dark' : 'light';
  const language = i18n.resolvedLanguage || i18n.language;
  const nextLanguage = language === 'he' ? 'en' : 'he';

  return (
    <div className="app-prefs">
      <button
        type="button"
        className="theme-switcher"
        onClick={() => setTheme(nextTheme)}
        aria-label={t(`theme.to_${nextTheme}`)}
        title={t(`theme.to_${nextTheme}`)}
        data-testid="theme-switcher"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {nextTheme === 'light'
            ? <path d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm-1-6h2v3.500h-2V1zm0 18.500h2V23h-2v-3.500zM1 11h3.500v2H1v-2zm18.500 0H23v2h-3.500v-2zM3.500 4.900l1.400-1.400L7.400 6 6 7.400 3.500 4.900zM16.600 18l1.400-1.400 2.500 2.500-1.400 1.400-2.500-2.500zM18 7.400 16.600 6l2.500-2.500 1.400 1.400L18 7.400zM6 16.600 7.400 18l-2.500 2.500-1.400-1.400L6 16.600z" />
            : <path d="M20.500 14.300A8.500 8.500 0 0 1 9.700 3.500a.6.6 0 0 0-.8-.7 9.700 9.700 0 1 0 12.300 12.300.6.6 0 0 0-.7-.8z" />}
        </svg>
      </button>
      <button
        type="button"
        className="language-switcher"
        onClick={() => persistLanguage(nextLanguage)}
        aria-label={nextLanguage === 'he' ? t('language.switchToHebrew') : t('language.switchToEnglish')}
        title={t('language.label')}
        data-testid="language-switcher"
      >
        {nextLanguage === 'he' ? 'עב' : 'EN'}
      </button>
    </div>
  );
};

export default LanguageSwitcher;
