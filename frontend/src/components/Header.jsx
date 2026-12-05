import React, { useState, useEffect, useRef } from 'react';
import { Bell, Globe, LifeBuoy, ChevronDown, Check } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

export default function Header({
  onOpenEmergency,
  onOpenAlertsModal,
}) {
  const [alertCount, setAlertCount] = useState(0);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langPickerRef = useRef(null);
  const { currentLang, setLanguage, languages, currentLanguageInfo, t } = useLanguage();

  useEffect(() => {
    fetch('/api/alerts/active')
      .then((res) => res.json())
      .then((data) => {
        if (data && Array.isArray(data.alerts)) {
          const realWarnings =
            typeof data.active_warning_count === 'number'
              ? data.active_warning_count
              : data.alerts.filter((a) => !a.is_routine_bulletin && !String(a.id || '').startsWith('ADV-GEN-')).length;
          setAlertCount(realWarnings);
        }
      })
      .catch(() => {});
  }, []);

  // Close language popover on outside click or Escape key
  useEffect(() => {
    if (!langMenuOpen) return;
    const handleOutside = (e) => {
      if (langPickerRef.current && !langPickerRef.current.contains(e.target)) {
        setLangMenuOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setLangMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [langMenuOpen]);

  const activeLang = currentLanguageInfo || languages.find((l) => l.code === currentLang) || languages[0];

  return (
    <header className="orca-header">
      <div className="header-brand">
        <div className="brand-logo-wrap">
          <svg className="brand-svg" viewBox="0 0 32 32" fill="none">
            <path
              d="M4 16C4 10 10 6 18 6C24 6 28 9 28 13C28 15 26 16.5 24 16.5C21 16.5 19 14.5 16 14.5C12 14.5 10 17 8 19C7 20 5.5 21 4 21C4 19 4 17.5 4 16Z"
              fill="#0369a1"
            />
            <circle cx="10" cy="12" r="1.5" fill="#38bdf8" />
            <path
              d="M18 19C16 19 14.5 20.5 13 22C11.5 23.5 10 24.5 7 24.5C8.5 25.5 11 26 14 26C20 26 25 22 26 18.5C24.5 19 21.5 19 18 19Z"
              fill="#0284c7"
            />
          </svg>
        </div>
        <div className="brand-text">
          <span className="brand-title">{t('appTitle', 'ORCA')}</span>
          <span className="brand-sub">{t('appSubtitle', 'Autonomous Ocean Intelligence & Navigation')}</span>
        </div>
      </div>

      <div className="header-actions">
        {/* Clean Maritime SOS Trigger */}
        <button
          type="button"
          className="header-sos-btn"
          onClick={onOpenEmergency}
          title={t('sosDistress', 'Emergency GMDSS Mayday Distress Beacon')}
          aria-label={t('sosDistress', 'Emergency SOS')}
        >
          <LifeBuoy size={15} strokeWidth={2.2} />
          <span className="sos-text">SOS</span>
        </button>

        {/* Clean Light-Matched Language Popover Selector */}
        <div className="header-lang-wrap" ref={langPickerRef}>
          <button
            type="button"
            id="orca-header-lang-select"
            className={`header-lang-trigger ${langMenuOpen ? 'open' : ''}`}
            onClick={() => setLangMenuOpen((prev) => !prev)}
            aria-haspopup="listbox"
            aria-expanded={langMenuOpen}
            aria-label={t('selectLanguage', 'Select Language')}
            title={t('selectLanguage', 'Select Language')}
          >
            <Globe size={15} strokeWidth={2} className="header-lang-icon" />
            <span className="header-lang-current">
              {activeLang?.native || 'English'}
            </span>
            <ChevronDown size={14} className={`header-lang-chevron ${langMenuOpen ? 'rotated' : ''}`} />
          </button>

          {langMenuOpen && (
            <div className="header-lang-menu" role="listbox" aria-label={t('selectLanguage', 'Select Language')}>
              {languages.map((lang) => {
                const isSelected = lang.code === currentLang;
                const showSubLabel = lang.label && lang.native && lang.label.toLowerCase() !== lang.native.toLowerCase();
                return (
                  <button
                    key={lang.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`header-lang-option ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      setLanguage(lang.code);
                      setLangMenuOpen(false);
                    }}
                  >
                    <span className="lang-opt-main">
                      <span className="lang-opt-native">{lang.native}</span>
                      {showSubLabel && <span className="lang-opt-sub">{lang.label}</span>}
                    </span>
                    {isSelected && <Check size={14} strokeWidth={2.5} className="lang-opt-check" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Alerts Bell */}
        <button
          type="button"
          className="header-icon-btn"
          onClick={onOpenAlertsModal}
          title={t('alertsTooltip', 'Active Maritime Advisories')}
          aria-label={t('alertsTooltip', 'Active Maritime Advisories')}
        >
          <Bell size={17} strokeWidth={2} />
          {alertCount > 0 && <span className="badge-count">{alertCount}</span>}
        </button>
      </div>
    </header>
  );
}
