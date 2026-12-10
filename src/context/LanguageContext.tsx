import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react';

export type AppLanguage = 'en' | 'sw';

const LANG_STORAGE_KEY = 'bingwa_auto_hub_lang';

const TRANSLATIONS = {
  en: {
    // Navigation & Layout
    nav_dashboard: 'Dashboard',
    nav_attendance: 'Attendance',
    nav_staff_attendance: 'Staff Attendance',
    nav_reports: 'Daily & Year Reports',
    nav_team_sales_reports: 'Team & Full Reports',
    nav_copetra: 'Copetra Analyst',
    nav_deal_pipeline: 'Deal Pipeline',
    nav_buy_in: 'Buy-In & Consign',
    nav_boss_profit: 'Boss Profit',
    nav_operations: 'Appointments & Tasks',
    nav_it: 'IT Support & Assets',
    nav_it_accounts: 'Reset Password',
    nav_it_roles: 'Create New Role',
    nav_document_vault: 'Document Vault',
    nav_staff: 'Staff & Access',
    nav_vehicles: 'Vehicles & Keys',
    nav_yard_ops: 'PDI, Import & Garage',
    nav_sales: 'Sales & Lipa Polepole',
    nav_invoice: 'Invoice',
    nav_client_care: 'Client Care & Leads',
    nav_finance: 'Finance & Books',
    nav_expenses: 'Yard Expenses',
    nav_settings: 'Office Settings',
    portal_subtitle: 'Private Internal Portal',
    log_out: 'Log Out',
    recent_alerts: 'Recent Alerts',
    no_alerts: 'No recent alerts.',
    close: 'Close',

    // Footer
    footer_portal: 'Internal Operations Portal',
    footer_rights: 'All rights reserved.',

    // Login
    login_portal_sub: 'Private Internal Operations Portal • Magomeni',
    login_heading_suffix: 'Staff Sign In',
    login_subtitle:
      'Authorized company employees only. Please sign in with your staff credentials.',
    login_identifier: 'Username, Email, or Phone',
    login_password: 'Password',
    login_forgot: 'Forgot Password? Request IT Reset',
    login_submit: 'Sign In to Workspace',

    // Greetings
    greet_morning: 'Good morning',
    greet_afternoon: 'Good afternoon',
    greet_evening: 'Good evening',

    // Dashboard
    dash_boss_sub: 'Executive overview across the Magomeni yard and departments.',
    dash_checked_in: 'Checked in at',
    dash_not_signed: 'You have not signed in for today yet.',
    dash_sign_in: 'Sign In',
    dash_record_sale: 'Record New Sale',
    dash_inspect_reports: 'Inspect Staff Reports',
    dash_staff_present: 'Staff Present Today',
    dash_verified_checkins: 'Verified office check-ins',
    dash_my_attendance: 'My Attendance Today',
    dash_yard_stock: 'Yard Stock Ready',
    dash_collected_today: 'Collected Today',
    dash_lipa_receivable: 'Lipa Polepole Receivable',
    dash_net_profit: 'Estimated Net Profit',
    dash_profit_sub: 'Sales minus vehicle cost & expenses',
    dash_open_tickets: 'Open IT Tickets',
    dash_my_sales: 'My Sales Closed',
    dash_my_work: 'My Work Today',
    dash_overdue_title: 'Overdue Lipa Polepole Alert',
    dash_open_lipa: 'Open Lipa Polepole Tracker',
  },
  sw: {
    // Navigation & Layout
    nav_dashboard: 'Dashibodi',
    nav_attendance: 'Mahudhurio',
    nav_staff_attendance: 'Mahudhurio ya Wafanyakazi',
    nav_reports: 'Ripoti za Siku & Mwaka',
    nav_team_sales_reports: 'Ripoti za Timu & Wote',
    nav_copetra: 'Mchambuzi Copetra',
    nav_deal_pipeline: 'Mtiririko wa Wateja',
    nav_buy_in: 'Ununuzi & Mali Kauli',
    nav_boss_profit: 'Faida ya Boss',
    nav_operations: 'Miadi & Kazi za Ofisi',
    nav_it: 'Msaada wa IT & Vifaa',
    nav_it_accounts: 'Badili Nenosiri',
    nav_it_roles: 'Tengeneza Role Mpya',
    nav_document_vault: 'Hifadhi ya Nyaraka',
    nav_staff: 'Wafanyakazi & Ruhusa',
    nav_vehicles: 'Magari & Funguo',
    nav_yard_ops: 'Ukaguzi, Uagizaji & Gereji',
    nav_sales: 'Mauzo & Lipa Polepole',
    nav_invoice: 'Ankara (Invoice)',
    nav_client_care: 'Wateja & Leads',
    nav_finance: 'Fedha & Hesabu',
    nav_expenses: 'Matumizi ya Yard',
    nav_settings: 'Mipangilio ya Ofisi',
    portal_subtitle: 'Mfumo wa Ndani wa Kampuni',
    log_out: 'Toka',
    recent_alerts: 'Taarifa za Hivi Karibuni',
    no_alerts: 'Hakuna taarifa mpya.',
    close: 'Funga',

    // Footer
    footer_portal: 'Mfumo wa Uendeshaji wa Ndani',
    footer_rights: 'Haki zote zimehifadhiwa.',

    // Login
    login_portal_sub: 'Mfumo wa Uendeshaji wa Ndani • Magomeni',
    login_heading_suffix: 'Ingia Kazini',
    login_subtitle:
      'Kwa wafanyakazi wa kampuni walioidhinishwa pekee. Tafadhali ingia na taarifa zako.',
    login_identifier: 'Username, Barua Pepe, au Simu',
    login_password: 'Nywila (Password)',
    login_forgot: 'Umesahau Password? Omba IT Reset',
    login_submit: 'Ingia Kwenye Mfumo',

    // Greetings
    greet_morning: 'Habari za asubuhi',
    greet_afternoon: 'Habari za mchana',
    greet_evening: 'Habari za jioni',

    // Dashboard
    dash_boss_sub: 'Muhtasari wa uongozi kwa yadi na idara zote za Magomeni.',
    dash_checked_in: 'Umeingia kazini saa',
    dash_not_signed: 'Bado hujajisajili mahudhurio ya leo.',
    dash_sign_in: 'Jisajili Leo',
    dash_record_sale: 'Rekodi Mauzo Mapya',
    dash_inspect_reports: 'Kagua Ripoti za Wafanyakazi',
    dash_staff_present: 'Waliofika Kazini Leo',
    dash_verified_checkins: 'Mahudhurio yaliyothibitishwa',
    dash_my_attendance: 'Mahudhurio Yangu Leo',
    dash_yard_stock: 'Magari Yaliyopo Tayari',
    dash_collected_today: 'Kilichokusanywa Leo',
    dash_lipa_receivable: 'Deni la Lipa Polepole',
    dash_net_profit: 'Makadirio ya Faida Halisi',
    dash_profit_sub: 'Mauzo toa bei ya ununuzi na matumizi',
    dash_open_tickets: 'Tiketi za IT Wazi',
    dash_my_sales: 'Mauzo Yangu',
    dash_my_work: 'Kazi Zangu Leo',
    dash_overdue_title: 'Tahadhari ya Deni Lililochelewa',
    dash_open_lipa: 'Fungua Lipa Polepole',
  },
} as const;

export type TranslationKey = keyof typeof TRANSLATIONS.en;

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: (key: TranslationKey) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function loadSavedLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'sw' ? 'sw' : 'en';
  } catch {
    return 'en';
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>(() =>
    loadSavedLanguage()
  );

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage error
    }
  }, []);

  const t = useCallback(
    (key: TranslationKey) => TRANSLATIONS[language][key] || TRANSLATIONS.en[key],
    [language]
  );

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
