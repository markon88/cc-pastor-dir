import { savePastors, getPastors, getStoredVersion, saveVersion, saveAmaGroups, getAmaGroups, saveChurchAddresses, getChurchAddresses, saveAmaSchedule, getAmaSchedule, saveVolunteers, getVolunteers } from './db.js';
import { VERSION as APP_VERSION } from './version.js';
import { initPastorsView, renderPastorsView } from './pastors.js';
import { buildChurchList, renderChurchesView, getChurchByName } from './churches.js';
import { initAmaView, renderAmaView, renderAmaGroupDetail } from './ama.js';
import { initVolunteersView, renderVolunteersView, getVolunteerById } from './volunteers.js';
import { renderPastorDetail, renderChurchDetail, renderVolunteerDetail } from './detail.js';
import { renderSupportView } from './support.js';
import { renderOfficeDirectoryView } from './officedirectory.js';
import { renderMyAmaScheduleView } from './myamaschedule.js';
import { setupFeedbackModal } from './feedback.js';
import { renderAdminView } from './admin.js';
import { renderMessagesView } from './messages.js';
import { renderMyEnrichmentView, renderTreasuryView } from './enrichment.js';
import { checkAmaBanner, initSchedule } from './ama-meetings.js';
import { initDisaster, checkDisasterActive, renderDisasterView, maybeShowSelfReportPrompt } from './disaster.js';
import { showTour, buildOnboardingSteps } from './welcome.js';


// ── State ────────────────────────────────────────────────────────────────────
let activeTab = 'pastors';
let pastors = [];
let amaGroups = [];
let detailStack = [];
let currentUser = null;
let volunteersEnabled = true;
let feedbackModal = null;

// ── DOM ───────────────────────────────────────────────────────────────────────
const mainContent = document.getElementById('main-content');
const tabs        = document.querySelectorAll('.tab-btn');
const loginScreen = document.getElementById('login-screen');
const appShell    = document.getElementById('app');

// ── Bootstrap ─────────────────────────────────────────────────────────────────
async function init() {
  // Auth check — must succeed before anything else renders
  const authRes = await fetch('/api/auth/session', {
    cache: 'no-store',
    headers: { 'X-App-Version': APP_VERSION },
  }).catch(() => null);
  if (!authRes || !authRes.ok) {
    showLoginScreen();
    return;
  }
  currentUser = await authRes.json();

  loginScreen.classList.add('hidden');
  appShell.classList.remove('hidden');
  document.getElementById('profile-account-info').textContent = `Signed in as ${currentUser.email}`;

  if (currentUser.isAdmin) {
    document.querySelector('[data-tab="admin"]').style.display = 'flex';
  }
  if (currentUser.messagesRole) {
    document.querySelector('[data-tab="messages"]').style.display = 'flex';
  }
  if (currentUser.treasuryRole) {
    document.querySelector('[data-tab="treasury"]').style.display = 'flex';
  }
  if (currentUser.hasEnrichment) {
    document.querySelector('[data-menu-tab="myenrichment"]').style.display = '';
  }
  await refreshVolunteersTab();

  // Register service worker and auto-reload when a new version takes over
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('/sw.js', { type: 'module' }).catch(() => {});
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloading) {
        reloading = true;
        window.location.reload();
      }
    });
  }

  // Load directory data — IndexedDB first, then API
  const data = await loadDirectoryData();
  if (!data) {
    mainContent.innerHTML = '<div class="empty-state">Unable to load directory.<br>Please connect to the internet and try again.</div>';
    setupTabs();
    return;
  }

  pastors   = data.pastors;
  amaGroups = data.amaGroups;

  initSchedule(data.amaSchedule);
  checkAmaBanner(document.getElementById('banners'), currentUser, pastors);

  initPastorsView(pastors);
  buildChurchList(pastors, data.churchAddresses, volunteersEnabled ? (data.volunteers ?? []) : []);
  initAmaView(amaGroups, pastors);
  initVolunteersView(data.volunteers ?? []);
  initDisaster(pastors, currentUser);

  feedbackModal = setupFeedbackModal(() => activeTab);
  setupTabs();
  renderTab('pastors');
  checkForUpdates();
  await refreshDisasterTab();
  // An urgent disaster self-report prompt takes priority over routine
  // announcements, since both are one-time, attention-grabbing overlays
  // shown right after login.
  await maybeShowSelfReportPrompt();
  await runPendingAnnouncements(currentUser, { volunteersEnabled });

  // Re-poll periodically so tabs gated by an admin-toggleable module flag
  // appear/disappear live without requiring a reload.
  setInterval(refreshDisasterTab, 5 * 60_000);
  setInterval(refreshVolunteersTab, 5 * 60_000);

  // PWAs often resume an existing JS context instead of reloading when brought
  // back to the foreground, so the once-on-load check above isn't enough —
  // re-check whenever the app becomes visible again, with a short cooldown so
  // rapid tab-switching doesn't spam the data-version endpoint.
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastCheck < 60_000) return;
    lastCheck = Date.now();
    checkForUpdates();
    refreshDisasterTab();
    refreshVolunteersTab();
  });
}

async function refreshVolunteersTab() {
  const res = await fetch('/api/volunteers/module-status', { cache: 'no-store' }).catch(() => null);
  volunteersEnabled = res && res.ok ? (await res.json()).enabled : true;
  document.querySelector('[data-tab="volunteers"]').style.display = volunteersEnabled ? 'flex' : 'none';
}

async function refreshDisasterTab() {
  const { active, isSimulation, moduleEnabled, canManage } = await checkDisasterActive();
  const tabBtn = document.querySelector('[data-tab="disaster"]');
  // Whole module has a master on/off switch (Admin tab, DB-backed): while
  // off, only admins and standing disaster admins can see the tab at all
  // (to configure/test before go-live) — everyone else sees nothing,
  // active incident or not.
  tabBtn.style.display = (canManage || (moduleEnabled && active)) ? 'flex' : 'none';
  tabBtn.querySelector('span:last-child').textContent = active && isSimulation ? 'Disaster (SIM)' : 'Disaster';
  if (activeTab === 'disaster') renderTab('disaster');
}

function getMyPastorRecord() {
  const lookupEmail = (currentUser?.directoryEmail ?? currentUser?.email)?.toLowerCase();
  if (!lookupEmail) return null;
  return pastors.find(p => p.email?.toLowerCase() === lookupEmail) ?? null;
}

// ── Announcements ────────────────────────────────────────────────────────────
// One-time overlays — the full onboarding tour, or a quick "what's new" card
// for a single feature — shown once per pastor account and tracked in the
// DB (see migrations/017_seen_announcements.sql), not per device. That means
// a new entry here reaches *everyone* who hasn't seen it, including pastors
// who logged in long before it existed, not just brand-new signups.
//
// To announce something new: add an entry with a fresh id and its `steps`
// (an array of {icon, title, body} — one entry renders as a single card,
// several as a swipeable tour). Old entries can be deleted once they're no
// longer useful to keep around; their id simply stops being checked.
function getAnnouncementQueue(user, opts) {
  return [
    { id: 'welcome-tour-2026-09', steps: buildOnboardingSteps(user, opts) },
    { id: 'sundown-calendar-2026-09', steps: [{
      icon: '🌅',
      title: 'New: Sundown Calendars',
      body: `Open any church or your own pastor page and scroll to <strong>Sundown Calendar</strong>. Pick a year to get a printable PDF showing when Sabbath begins and ends each week, with that Sabbath's offering. Times are calculated for each church's location. From your pastor page, you get one PDF with a page for each of your churches, ready to print or share.`,
    }] },
  ];
}

async function runPendingAnnouncements(user, opts) {
  const seen = new Set(user.seenAnnouncements ?? []);
  for (const { id, steps } of getAnnouncementQueue(user, opts)) {
    if (seen.has(id)) continue;
    await showTour(steps);
    fetch('/api/announcements/seen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => {});
  }
}

function showLoginScreen() {
  loginScreen.classList.remove('hidden');
  appShell.classList.add('hidden');
  const error = new URLSearchParams(location.search).get('error');
  if (error) {
    const msg = document.getElementById('login-error-msg');
    msg.textContent = error === 'not_allowed'
      ? 'Your email is not authorized to access this directory. Contact the conference office for access.'
      : 'Sign-in failed. Please try again.';
    msg.classList.remove('hidden');
    history.replaceState(null, '', location.pathname);
  }
}

// ── Data loading ──────────────────────────────────────────────────────────────
async function loadDirectoryData() {
  // Try IndexedDB first — works offline after first authenticated load
  try {
    const [stored, storedAma, storedChurches, storedSchedule, storedVolunteers] = await Promise.all([
      getPastors(),
      getAmaGroups(),
      getChurchAddresses(),
      getAmaSchedule(),
      getVolunteers(),
    ]);
    if (stored?.length > 0 && storedAma && storedChurches && storedSchedule !== null) {
      return { pastors: stored, amaGroups: storedAma, churchAddresses: storedChurches, amaSchedule: storedSchedule, volunteers: storedVolunteers ?? [] };
    }
  } catch {
    // Fall through to API fetch
  }

  // Fetch from auth-protected API
  try {
    const res = await fetch('/api/data', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    await Promise.all([
      savePastors(data.pastors).catch(() => {}),
      saveAmaGroups(data.amaGroups).catch(() => {}),
      saveChurchAddresses(data.churchAddresses).catch(() => {}),
      saveAmaSchedule(data.amaSchedule ?? []).catch(() => {}),
      saveVolunteers(data.volunteers ?? []).catch(() => {}),
      saveVersion(data.version).catch(() => {}),
    ]);
    return data;
  } catch {
    return null;
  }
}

// ── Background data update ──────────────────────────────────────────────────
// Returns true if new data was found and applied, false otherwise (including
// on failure) — so callers (e.g. the Support page button) can report status.
export async function checkForUpdates() {
  try {
    const vRes = await fetch('/api/data-version', { cache: 'no-store' });
    if (!vRes.ok) return false;
    const { version: serverVersion } = await vRes.json();
    const stored = await getStoredVersion();
    if (serverVersion === stored) return false;

    const dataRes = await fetch('/api/data', { cache: 'no-store' });
    if (!dataRes.ok) return false;
    const data = await dataRes.json();
    await Promise.all([
      savePastors(data.pastors).catch(() => {}),
      saveAmaGroups(data.amaGroups).catch(() => {}),
      saveChurchAddresses(data.churchAddresses).catch(() => {}),
      saveAmaSchedule(data.amaSchedule ?? []).catch(() => {}),
      saveVolunteers(data.volunteers ?? []).catch(() => {}),
      saveVersion(serverVersion).catch(() => {}),
    ]);
    pastors   = data.pastors;
    amaGroups = data.amaGroups;
    initSchedule(data.amaSchedule);
    checkAmaBanner(document.getElementById('banners'), currentUser, pastors);
    initPastorsView(pastors);
    buildChurchList(pastors, data.churchAddresses, volunteersEnabled ? (data.volunteers ?? []) : []);
    initAmaView(amaGroups, pastors);
    initVolunteersView(data.volunteers ?? []);
    if (detailStack.length === 0) renderTab(activeTab);
    return true;
  } catch {
    // Offline — fail silently
    return false;
  }
}

// ── Tab navigation ────────────────────────────────────────────────────────────
function setupTabs() {
  tabs.forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      if (tab === activeTab && detailStack.length === 0) return;
      detailStack = [];
      setActiveTab(tab);
      renderTab(tab);
    });
  });

  setupProfileMenu();
}

// ── Profile menu (top-right) ─────────────────────────────────────────────────
function setupProfileMenu() {
  const profileBtn      = document.getElementById('profile-btn');
  const profileDropdown = document.getElementById('profile-dropdown');

  const closeMenu = () => {
    profileDropdown.classList.add('hidden');
    profileBtn.setAttribute('aria-expanded', 'false');
  };

  profileBtn.addEventListener('click', e => {
    e.stopPropagation();
    const isOpen = !profileDropdown.classList.contains('hidden');
    profileDropdown.classList.toggle('hidden', isOpen);
    profileBtn.setAttribute('aria-expanded', String(!isOpen));
  });

  document.addEventListener('click', e => {
    if (!profileDropdown.contains(e.target) && e.target !== profileBtn) closeMenu();
  });

  profileDropdown.querySelectorAll('.profile-menu-item').forEach(item => {
    item.addEventListener('click', () => {
      closeMenu();

      const action = item.dataset.menuAction;
      if (action === 'feedback') {
        feedbackModal.open();
        return;
      }
      if (action === 'logout') {
        fetch('/api/auth/logout', { method: 'POST' }).catch(() => {}).finally(() => window.location.reload());
        return;
      }

      const tab = item.dataset.menuTab;
      if (tab === activeTab && detailStack.length === 0) return;
      detailStack = [];
      setActiveTab(tab);
      renderTab(tab);
    });
  });
}

function setActiveTab(tab) {
  activeTab = tab;
  tabs.forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tab));
}

function renderTab(tab) {
  detailStack = [];
  if (tab === 'pastors') {
    renderPastorsView(mainContent, id => showPastorDetail(id));
  } else if (tab === 'churches') {
    renderChurchesView(mainContent, name => showChurchDetail(name));
  } else if (tab === 'groups') {
    renderAmaView(mainContent, id => showAmaGroupDetail(id));
  } else if (tab === 'volunteers') {
    renderVolunteersView(mainContent, id => showVolunteerDetail(id));
  } else if (tab === 'support') {
    renderSupportView(mainContent);
  } else if (tab === 'officedirectory') {
    renderOfficeDirectoryView(mainContent);
  } else if (tab === 'myama') {
    renderMyAmaScheduleView(mainContent, getMyPastorRecord(), amaGroups, checkForUpdates);
  } else if (tab === 'admin') {
    renderAdminView(mainContent);
  } else if (tab === 'disaster') {
    renderDisasterView(mainContent);
  } else if (tab === 'messages') {
    renderMessagesView(mainContent, currentUser.messagesRole);
  } else if (tab === 'myenrichment') {
    renderMyEnrichmentView(mainContent);
  } else if (tab === 'treasury') {
    renderTreasuryView(mainContent, currentUser.treasuryRole);
  }
}

// ── Detail navigation ─────────────────────────────────────────────────────────
function showPastorDetail(id) {
  const pastor = pastors.find(p => p.id === id);
  detailStack.push({ type: 'pastor', id });
  renderPastorDetail(mainContent, pastor, goBack, name => showChurchDetail(name), name => {
    const group = amaGroups.find(g => g.name === name);
    if (group) showAmaGroupDetail(group.id);
  });
  mainContent.scrollTop = 0;
}

function showChurchDetail(name) {
  const church = getChurchByName(name);
  detailStack.push({ type: 'church', name });
  renderChurchDetail(mainContent, church, id => showPastorDetail(id), goBack, id => showVolunteerDetail(id));
  mainContent.scrollTop = 0;
}

function showVolunteerDetail(id) {
  const volunteer = getVolunteerById(id);
  detailStack.push({ type: 'volunteer', id });
  renderVolunteerDetail(mainContent, volunteer, goBack, name => showChurchDetail(name));
  mainContent.scrollTop = 0;
}

function showAmaGroupDetail(groupId) {
  detailStack.push({ type: 'ama-group', id: groupId });
  renderAmaGroupDetail(mainContent, groupId, id => showPastorDetail(id), goBack);
  mainContent.scrollTop = 0;
}

function goBack() {
  detailStack.pop();
  if (detailStack.length === 0) {
    renderTab(activeTab);
    return;
  }
  const prev = detailStack[detailStack.length - 1];
  detailStack.pop();
  if (prev.type === 'pastor') showPastorDetail(prev.id);
  else if (prev.type === 'church') showChurchDetail(prev.name);
  else if (prev.type === 'ama-group') showAmaGroupDetail(prev.id);
  else if (prev.type === 'volunteer') showVolunteerDetail(prev.id);
}

// ── Start ─────────────────────────────────────────────────────────────────────
init();
