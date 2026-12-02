import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { useAdminCases } from '@/pages/Admin/hooks/useAdminData';
import AdminToasts from './components/AdminToasts';
import { useState } from 'react';
import { AdminProvider } from '@/pages/Admin/context/AdminContext';
import { useAdminContext } from '@/pages/Admin/context/AdminContext.shared';
import { ConfirmProvider } from '@/pages/Admin/components/AdminUI';
import { useConfirm } from '@/pages/Admin/components/AdminUI/ConfirmContext';

import CaseForm from './forms/CaseForm';
import ZoneForm from './forms/ZoneForm';
import LevelForm from './forms/LevelForm';
import EvidenceForm from './forms/EvidenceForm';
import CharacterForm from './forms/CharacterForm'; 
import AdminInterrogationBuilder from './forms/QuestionForm/AdminInterrogationBuilder';
import AdminLocationBuilder from './forms/QuestionForm/AdminLocationBuilder';
import InvestigationRequestForm from './forms/InvestigationRequestForm';
import { useAdminTranslation } from '@/pages/Admin/hooks/useAdminTranslation';
import adminDashboardStyles from './AdminDashboard.module.css';

type AdminTab = 'cases' | 'zones' | 'levels' | 'interrogation' | 'location' | 'evidences' | 'characters' | 'requests';

function AdminDashboardContent({ activeTab, setActiveTab }: { activeTab: AdminTab; setActiveTab: (tab: AdminTab) => void }) {
  const catalog = useAdminCases();
  const { t: translate } = useTranslation();
  const { adminT } = useAdminTranslation();
  const t = adminT.adminDashboard;
  const confirm = useConfirm();
  const navigate = useNavigate();

  const {
    isLoading, error, retry, cases, availableZones, availableLevels,
    caseId, setCaseId, zoneId, setZoneId, levelId, setLevelId,
    isDirty, setIsDirty
  } = useAdminContext();

  const handleTabChange = async (tab: AdminTab) => {
    if (isDirty) {
      const leave = await confirm({ message: t.unsavedChangesConfirm, danger: true });
      if (!leave) return;
      setIsDirty(false);
    }
    setActiveTab(tab);
  };

  if (isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
        <div className="terminal-text">{t.loadingConnection}</div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '50vh' }}>
        <div>
          <p className="terminal-text error" role="alert">{t.systemError(error.message)}</p>
          <button type="button" className={adminDashboardStyles['admin-tab-btn']}
            onClick={() => void retry()}>{translate('pages.mainMenu.resumeRetry')}</button>
        </div>
      </div>
    );
  }

  return (
    <div className={adminDashboardStyles['admin-dashboard-layout']}>
      {/* THE TACTICAL SIDEBAR */}
      <aside className={adminDashboardStyles['admin-sidebar']}>
        
        {/* GLOBAL CONTEXT SELECTORS */}
        <div className={adminDashboardStyles['admin-global-selectors']}>
          <Link to="/admin/payments" onClick={async event => {
            if (!isDirty) return;
            event.preventDefault();
            if (await confirm({ message: t.unsavedChangesConfirm, danger: true })) {
              setIsDirty(false);
              navigate('/admin/payments');
            }
          }}>{translate('adminPayments.title')}</Link>
          <div className={adminDashboardStyles['form-group']}>
            <label>{t.activeCaseLabel}</label>
            <select className={adminDashboardStyles['admin-input']} value={caseId} onChange={(e) => setCaseId(e.target.value)}>
              <option value="">{t.globalDatabaseOption}</option>
              {cases.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
            {catalog.isFetchNextPageError && <p role="alert">{translate('pages.mainMenu.failedToLoad')}</p>}
            {(catalog.hasNextPage || catalog.isFetchNextPageError) && (
              <button className={adminDashboardStyles['admin-tab-btn']} type="button" disabled={catalog.isFetching}
                onClick={() => void catalog.fetchNextPage()}>
                {translate(catalog.isFetchNextPageError ? 'pages.mainMenu.resumeRetry' : 'pages.mainMenu.resumeMore')}
              </button>
            )}
            {catalog.isFetchingNextPage && <p role="status">{translate('pages.mainMenu.decrypting')}</p>}
          </div>
          
          <div className={adminDashboardStyles['form-group']}>
            <label>{t.activeZoneLabel}</label>
            <select className={adminDashboardStyles['admin-input']} value={zoneId} onChange={(e) => setZoneId(e.target.value)} disabled={!caseId}>
              <option value="">{t.allZonesOption}</option>
              {availableZones.map(z => <option key={z.id} value={z.id}>{z.order_index}: {z.title}</option>)}
            </select>
          </div>

          <div className={adminDashboardStyles['form-group']}>
            <label>{t.activeLevelLabel}</label>
            <select className={adminDashboardStyles['admin-input']} value={levelId} onChange={(e) => setLevelId(e.target.value)} disabled={!zoneId}>
              <option value="">{t.allLevelsOption}</option>
              {availableLevels.map(l => <option key={l.id} value={l.id}>{l.order_index}: {l.title} ({l.presentation_type})</option>)}
            </select>
          </div>
        </div>

        {/* NAVIGATION MENUS */}
        <div className={adminDashboardStyles['admin-nav-group']}>
          <h4 className={adminDashboardStyles['admin-nav-group-title']}>{t.narrativeHierarchyGroup}</h4>
          <nav className={adminDashboardStyles['admin-nav-menu']}>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'cases' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('cases')}>{t.casesTab}</button>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'zones' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('zones')}>{t.zonesTab}</button>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'levels' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('levels')}>{t.levelsTab}</button>
          </nav>
        </div>

        <div className={adminDashboardStyles['admin-nav-group']}>
          <h4 className={adminDashboardStyles['admin-nav-group-title']}>{t.nodeBuildersGroup}</h4>
          <nav className={adminDashboardStyles['admin-nav-menu']}>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'interrogation' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('interrogation')}>{t.interrogationTab}</button>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'location' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('location')}>{t.locationTab}</button>
          </nav>
        </div>

        <div className={adminDashboardStyles['admin-nav-group']}>
          <h4 className={adminDashboardStyles['admin-nav-group-title']}>{t.databaseAssetsGroup}</h4>
          <nav className={adminDashboardStyles['admin-nav-menu']}>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'evidences' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('evidences')}>{t.evidencesTab}</button>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'characters' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('characters')}>{t.charactersTab}</button>
            <button className={`${adminDashboardStyles['admin-tab-btn']} ${activeTab === 'requests' ? adminDashboardStyles['active'] : ''}`} onClick={() => handleTabChange('requests')}>{t.requestsTab}</button>
          </nav>
        </div>
      </aside>

      {/* MAIN WORKSPACE */}
      <main className={adminDashboardStyles['admin-workspace']}>
        {activeTab === 'cases' && <CaseForm />}
        {activeTab === 'zones' && <ZoneForm />}
        {activeTab === 'levels' && <LevelForm />}
        {activeTab === 'interrogation' && <AdminInterrogationBuilder />}
        {activeTab === 'location' && <AdminLocationBuilder />}
        {activeTab === 'evidences' && <EvidenceForm />}
        {activeTab === 'characters' && <CharacterForm key={caseId} />}
        {activeTab === 'requests' && <InvestigationRequestForm />}
      </main>
    </div>
  );
}

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState<AdminTab>('cases');
  return (
    <ConfirmProvider>
      <AdminToasts />
      <AdminProvider tab={activeTab}>
        <AdminDashboardContent activeTab={activeTab} setActiveTab={setActiveTab} />
      </AdminProvider>
    </ConfirmProvider>
  );
}
