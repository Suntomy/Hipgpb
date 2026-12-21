import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const $ = (s) => document.querySelector(s);
const modal = $('#authModal');
let supabase = null;
let session = null;
let profile = null;
let accounts = [];
let balances = [];
let adminData = null;

const titles = {
  overview: ['Account overview', 'Your financial workspace at a glance.'],
  accounts: ['My accounts', 'View your account identifiers and ledger-derived balances.'],
  payments: ['Payments & transfers', 'Fund your account through verified payment partners.'],
  trading: ['Global Pilgrim Trade terminal', 'Manual and automated trading workspace. Live execution requires a verified broker connection.'],
  robot: ['Automated trading robot', 'Configure a 6–7 second market scan and risk limits. Monitoring does not place live orders until a broker is approved.'],
  mining: ['Global Pilgrim Mining', 'PGC network, mining and staking records.'],
  command: ['Security & Communications Command Centre', 'Authorised network inventory, defensive security, radio and television monitoring workspace.'],
  support: ['Messages & support', 'Send a secure message to the Global Pilgrim support team.'],
  admin: ['Administrator console', 'Customer oversight, journal monitoring and reconciliation exceptions.']
};

function toast(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('show');
  window.setTimeout(() => el.classList.remove('show'), 3500);
}
function showMessage(message, isError = false) {
  const el = $('#authMessage'); el.textContent = message; el.style.color = isError ? '#a34d38' : '#3b8b6c';
}
function setModal(mode) {
  modal.classList.add('show'); modal.setAttribute('aria-hidden', 'false');
  $('#loginForm').classList.toggle('hidden', mode !== 'login');
  $('#registerForm').classList.toggle('hidden', mode !== 'register');
  $('#resetForm').classList.toggle('hidden', mode !== 'reset');
  $('#modalEyebrow').textContent = mode === 'register' ? 'JOIN THE ECOSYSTEM' : mode === 'reset' ? 'ACCOUNT RECOVERY' : 'SECURE ACCESS';
  $('#modalTitle').textContent = mode === 'register' ? 'Start your journey.' : mode === 'reset' ? 'Reset your password.' : 'Welcome back.';
  $('#modalSub').textContent = mode === 'register' ? 'Create your Global Pilgrim customer profile.' : mode === 'reset' ? 'We will email you a secure password-reset link.' : 'Sign in to your secure account workspace.';
  showMessage('');
}
function closeModal() { modal.classList.remove('show'); modal.setAttribute('aria-hidden', 'true'); }

document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); setModal(b.dataset.open); }));
document.querySelectorAll('[data-switch]').forEach(b => b.addEventListener('click', () => setModal(b.dataset.switch)));
$('#closeModal').addEventListener('click', closeModal);
modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
$('#forgotBtn').addEventListener('click', () => { $('#resetEmail').value = $('#loginEmail').value; setModal('reset'); });
$('#year').textContent = new Date().getFullYear();

async function init() {
  try {
    const cfg = await fetch('/api/config').then(r => r.json());
    if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
      supabase = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
      const { data } = await supabase.auth.getSession();
      session = data.session;
      if (session) await enterWorkspace();
      supabase.auth.onAuthStateChange(async (_event, newSession) => {
        session = newSession;
        if (newSession) await enterWorkspace();
        else leaveWorkspace();
      });
    }
  } catch (e) { console.error('Startup error:', e); }
}

$('#registerForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!supabase) return showMessage('Platform authentication is not configured yet. Ask the site administrator to configure Supabase.', true);
  const full_name = $('#regName').value.trim();
  const email = $('#regEmail').value.trim();
  const password = $('#regPassword').value;
  if (password.length < 12) return showMessage('Use a password with at least 12 characters.', true);
  const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name } } });
  if (error) return showMessage(error.message, true);
  if (data.session) { session = data.session; closeModal(); await enterWorkspace(); }
  else showMessage('Registration received. Check your email to confirm your address before signing in.');
});

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!supabase) return showMessage('Platform authentication is not configured yet. Ask the site administrator to configure Supabase.', true);
  const { data, error } = await supabase.auth.signInWithPassword({ email: $('#loginEmail').value.trim(), password: $('#loginPassword').value });
  if (error) return showMessage(error.message, true);
  session = data.session; closeModal(); await enterWorkspace();
});

$('#resetForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!supabase) return showMessage('Password recovery is not configured yet.', true);
  const email = $('#resetEmail').value.trim();
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/?recovery=1` });
  if (error) return showMessage(error.message, true);
  showMessage('If this email belongs to an account, a password-reset link has been sent.');
});

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, ...(options.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Request failed.');
  return body;
}

async function enterWorkspace() {
  if (!session) return;
  try {
    const data = await api('/api/me');
    profile = data.profile; accounts = data.accounts || []; balances = data.balances || [];
    $('#userLabel').textContent = profile.full_name || profile.email;
    $('#kycStatus').textContent = `KYC: ${(profile.kyc_status || 'not_submitted').replaceAll('_',' ').toUpperCase()}`;
    $('#dashboard').classList.remove('hidden'); document.querySelector('main').classList.add('hidden'); document.querySelector('.topbar').classList.add('hidden'); document.querySelector('.footer').classList.add('hidden');
    const admin = profile.role === 'admin' || profile.role === 'compliance';
    document.querySelectorAll('.side-admin').forEach(el => el.classList.toggle('hidden', !admin));
    renderView('overview');
  } catch (e) { toast(e.message); }
}
function leaveWorkspace() {
  $('#dashboard').classList.add('hidden'); document.querySelector('main').classList.remove('hidden'); document.querySelector('.topbar').classList.remove('hidden'); document.querySelector('.footer').classList.remove('hidden');
}
$('#logoutBtn').addEventListener('click', async () => { if (supabase) await supabase.auth.signOut(); session = null; leaveWorkspace(); toast('You have signed out.'); });
document.querySelectorAll('.side-link[data-view]').forEach(b => b.addEventListener('click', () => renderView(b.dataset.view)));

function money(minor, currency='NGN') {
  const decimals = ['NGN','USD','EUR','GBP'].includes(currency) ? 2 : 6;
  return new Intl.NumberFormat(undefined, { style:'currency', currency: currency.length===3 ? currency : 'USD', maximumFractionDigits: decimals }).format(Number(minor || 0) / 100);
}
function accountRows() {
  if (!accounts.length) return '<div class="empty-state">No customer accounts are available yet.</div>';
  return `<table class="data-table"><thead><tr><th>ACCOUNT</th><th>TYPE</th><th>CURRENCY</th><th>LEDGER BALANCE</th><th>STATUS</th></tr></thead><tbody>${accounts.map(a => {
    const b = balances.find(x => x.account_id === a.id);
    return `<tr><td>${escapeHtml(a.account_number || '—')}</td><td>${escapeHtml(a.account_type)}</td><td>${escapeHtml(a.currency)}</td><td>${money(b?.balance_minor || 0, a.currency)}</td><td>${escapeHtml(a.status)}</td></tr>`;
  }).join('')}</tbody></table>`;
}
function escapeHtml(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function renderView(view) {
  if (view === 'admin' && !['admin','compliance'].includes(profile?.role)) return toast('Administrator access required.');
  document.querySelectorAll('.side-link').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('#viewTitle').textContent = titles[view][0]; $('#viewSubtitle').textContent = titles[view][1];
  const content = $('#viewContent');
  if (view === 'overview') {
    const total = balances.filter(b => b.currency === 'NGN').reduce((s,b) => s + Number(b.balance_minor || 0), 0);
    content.innerHTML = `<div class="dash-grid"><div class="dash-card"><small>NGN LEDGER BALANCE</small><strong>${money(total)}</strong><p>Calculated from completed journal entries</p></div><div class="dash-card"><small>ACTIVE ACCOUNTS</small><strong>${accounts.filter(a=>a.status==='active').length}</strong><p>Internal GPB account identifiers</p></div><div class="dash-card"><small>PROFILE STATUS</small><strong>${escapeHtml((profile.kyc_status||'pending').replaceAll('_',' '))}</strong><p>Identity verification status</p></div></div><div class="panel"><h3>Account balances</h3>${accountRows()}</div><div class="panel"><div class="notice">Your ten-digit account number is an internal Global Pilgrim identifier. It is not a bank-issued virtual account number until a licensed banking partner provisions and verifies one.</div></div>`;
  } else if (view === 'accounts') {
    content.innerHTML = `<div class="panel"><h3>Your account directory</h3>${accountRows()}<p class="muted">Balances are derived from immutable, completed ledger entries. Pending payment notifications do not increase spendable balances.</p></div><div class="panel"><h3>Identity verification</h3><p class="muted">KYC status: <b>${escapeHtml(profile.kyc_status)}</b>. Secure identity-document upload and compliance review must be configured with a private storage bucket before accepting real identity documents.</p></div>`;
  } else if (view === 'payments') {
    content.innerHTML = `<div class="panel"><h3>Add money through OPay</h3><p class="muted">OPay checkout opens on the provider's hosted payment page. Funds are posted only after a verified callback and balanced ledger posting.</p><form id="depositForm"><div class="field-grid"><label class="field">Amount (NGN)<input type="number" id="depositAmount" min="100" max="1000000" step="1" required placeholder="e.g. 5000"></label></div><div class="action-row"><button class="small-btn primary" type="submit">Continue to OPay checkout ↗</button></div></form><p class="muted" id="paymentStatus"></p></div><div class="panel"><h3>Other payment rails</h3><p class="muted">Card acquiring, bank transfer, virtual accounts, withdrawals, Western Union, GPay, Grey and UniPay are integration slots only. They become active after the relevant provider contract, credentials, settlement callbacks and compliance approval are configured. Never send funds to an account number displayed here until it is partner-verified.</p></div>`;
    $('#depositForm').addEventListener('submit', async e => {
      e.preventDefault(); const amountNaira = Number($('#depositAmount').value); const status = $('#paymentStatus');
      try { status.textContent = 'Creating a secure payment session…'; const result = await api('/api/opay/create', { method:'POST', body:JSON.stringify({amountNaira}) }); location.href = result.cashierUrl; }
      catch(err) { status.textContent = err.message; }
    });
  } else if (view === 'trading') {
    content.innerHTML = `<div class="notice">LIVE TRADING IS NOT CONNECTED. This terminal currently provides configuration and monitoring controls only. No live prices, orders, executions or profits are fabricated. Connect an approved broker/exchange and verify its market-data feed before enabling real orders.</div>
      <div class="dash-grid terminal-stats"><div class="dash-card"><small>MARKET FEED</small><strong>Not connected</strong><p>Waiting for authenticated provider</p></div><div class="dash-card"><small>OPEN POSITIONS</small><strong>0</strong><p>Broker-confirmed positions only</p></div><div class="dash-card"><small>REALIZED PROFIT</small><strong>—</strong><p>Only reconciled executions count</p></div></div>
      <div class="panel"><div class="panel-title-row"><h3>Market watch</h3><span class="terminal-status">FEED OFFLINE</span></div><div class="field-grid"><label class="field">Instrument<select id="tradeSymbol"><option>EUR/USD</option><option>GBP/USD</option><option>USD/NGN</option><option>BTC/USDT</option><option>ETH/USDT</option><option>PGC/USDT (unverified)</option><option>XAU/USD</option><option>NASDAQ 100</option></select></label><label class="field">Chart timeframe<select><option>1 minute</option><option>5 minutes</option><option>15 minutes</option><option>1 hour</option><option>4 hours</option><option>1 day</option></select></label></div><div class="chart-placeholder"><span>◫</span><b>Chart awaits licensed market data</b><small>Candlestick · Line · Bar · Heikin-Ashi · Renko</small></div><p class="muted">Planned tools: order book and market depth, multi-timeframe charts, RSI, MACD, Bollinger Bands, ATR, ADX, economic calendar, news, alerts, stop-loss, take-profit and trailing stops.</p></div>
      <div class="panel"><h3>Manual order ticket</h3><div class="field-grid"><label class="field">Order size<input type="number" min="0" step="any" placeholder="Enter amount" disabled></label><label class="field">Order type<select disabled><option>Market</option><option>Limit</option><option>Stop</option></select></label></div><div class="action-row"><button class="small-btn" disabled>Buy — broker offline</button><button class="small-btn" disabled>Sell — broker offline</button></div><p class="muted">Manual orders activate only after broker authentication, instrument permissions, price validation and pre-trade risk checks.</p></div>
      <div class="panel"><h3>Account & profit wallets</h3><div class="dash-grid"><div class="dash-card"><small>TRADING ACCOUNT</small><strong>Not provisioned</strong><p>Broker-issued account ID appears after connection</p></div><div class="dash-card"><small>PROFIT BALANCE</small><strong>₦0.00</strong><p>Only broker-settled realized profit</p></div><div class="dash-card"><small>RISK STATUS</small><strong>Protected</strong><p>Live execution disabled</p></div></div><div class="action-row"><button class="small-btn" disabled>Transfer profit to main balance</button><button class="small-btn" disabled>Withdraw profit</button></div></div>
      <div class="panel broker-links"><div class="panel-title-row"><h3>Broker & MetaTrader connections</h3><span class="terminal-status">EXTERNAL ACCOUNT LINKS</span></div>
        <p class="muted">Open these services in their official websites or apps and sign in there. Global Pilgrim does not collect or store your broker/MQL5 passwords. Private account pages require your own authenticated session.</p>
        <h4>Grand Capital account</h4><div class="broker-link-grid">
          <a href="https://grandcapital.net/account/payments/deposit" target="_blank" rel="noopener noreferrer">Deposit</a>
          <a href="https://grandcapital.net/account/payments/withdraw" target="_blank" rel="noopener noreferrer">Withdraw</a>
          <a href="https://grandcapital.net/account/payments/transfer" target="_blank" rel="noopener noreferrer">Transfer</a>
          <a href="https://grandcapital.net/account/requests" target="_blank" rel="noopener noreferrer">Requests</a>
          <a href="https://grandcapital.net/account/proptrading" target="_blank" rel="noopener noreferrer">Prop trading</a>
          <a href="https://grandcapital.net/account/trading" target="_blank" rel="noopener noreferrer">Trading account</a>
          <a href="https://grandcapital.net/account/copytrading" target="_blank" rel="noopener noreferrer">Copy trading</a>
          <a href="https://grandcapital.net/account/investment/portfolio" target="_blank" rel="noopener noreferrer">Investment portfolio</a>
          <a href="https://grandcapital.net/account/profile/info" target="_blank" rel="noopener noreferrer">Profile information</a>
          <a href="https://grandcapital.net/account/profile/documents" target="_blank" rel="noopener noreferrer">Identity documents</a>
          <a href="https://grandcapital.net/account/profile/security" target="_blank" rel="noopener noreferrer">Account security</a>
        </div>
        <h4>MetaTrader & MQL5</h4><div class="broker-link-grid">
          <a href="https://apps.apple.com/us/app/metatrader-5/id413251709" target="_blank" rel="noopener noreferrer">MetaTrader 5 for iOS</a>
          <a href="https://apps.apple.com/us/app/metatrader-4/id496212596" target="_blank" rel="noopener noreferrer">MetaTrader 4 for iOS</a>
          <a href="https://www.mql5.com/en/signals/mt5" target="_blank" rel="noopener noreferrer">MQL5 MT5 Signals</a>
          <a href="https://www.mql5.com/en/welcome/en-metatrader-5-android-phone-trading-system" target="_blank" rel="noopener noreferrer">MetaTrader 5 Android</a>
        </div>
        <h4>FX registration on Global Pilgrim</h4><p class="muted">A registration application can be collected on this site, but broker account creation and FX trading require a licensed broker partner, approved referral/introducing-broker arrangement, KYC checks and a secure server-side integration. No broker registration is activated by this directory alone.</p>
        <div class="notice">Connection status: Grand Capital — not authenticated · MetaTrader — external app required · MQL5 signal — external service; subscription and signal copying must be authorised in your MQL5/MetaTrader account. No orders, balances or signal performance are synced yet.</div>
      </div>`;
  } else if (view === 'robot') {
    content.innerHTML = `<div class="notice">SAFETY DEFAULT: the robot can scan and evaluate signals, but live order placement is disabled until a broker is connected, the account owner enables live mode, and risk limits are approved. Automated trading can lose money; no profit is guaranteed.</div>
      <div class="panel"><h3>Section B · Trading robot controls</h3><div class="field-grid"><label class="field">Scan interval<select id="robotInterval"><option value="6">Every 6 seconds</option><option value="7" selected>Every 7 seconds</option></select></label><label class="field">Market symbol<select id="robotSymbol"><option>EUR/USD</option><option>GBP/USD</option><option>BTC/USDT</option><option>ETH/USDT</option><option>XAU/USD</option></select></label><label class="field">Maximum trade notional<input id="robotMax" type="number" min="1" max="1000000000000" step="any" value="1000"></label><label class="field">Maximum open trades<input id="robotCount" type="number" min="1" max="100" value="1"></label><label class="field">Stop-loss limit (%)<input id="robotStop" type="number" min="0.1" max="100" step="0.1" value="1"></label><label class="field">Take-profit target (%)<input id="robotTarget" type="number" min="0.1" max="100" step="0.1" value="2"></label></div><div class="action-row"><button class="small-btn primary" id="robotStart">Start market monitoring</button><button class="small-btn" id="robotStopBtn" disabled>Stop monitoring</button></div><p class="muted" id="robotState" role="status">Robot stopped. No market feed connected.</p><p class="muted" id="robotLastScan">Last scan: —</p></div>
      <div class="panel"><h3>Robot signal and execution log</h3><div class="robot-log" id="robotLog">No scans yet. Connect a licensed live or demo market-data provider to begin signal evaluation.</div></div>
      <div class="panel"><h3>Strategy controls</h3><p class="muted">Planned strategies include trend-following, scalping, breakout, reversal, swing and portfolio rebalancing. Each strategy must be backtested and forward-tested. The robot must check spread, liquidity, slippage, market status, duplicate orders, exposure, margin and daily-loss limits before any order.</p><p class="muted">The requested 1,000,000,000,000 notional ceiling is a configuration maximum only, not a promise that a broker will accept that order size. Actual limits depend on the broker, instrument, available funds and applicable law.</p></div>`;
    let robotTimer = null;
    const start = $('#robotStart'), stop = $('#robotStopBtn');
    const scan = () => { $('#robotLastScan').textContent = `Last scan attempt: ${new Date().toLocaleString()}`; $('#robotLog').textContent = 'Scan attempted. No authenticated price feed is connected; no signal can be validated and no order was placed.'; };
    start.addEventListener('click', () => { const max = Number($('#robotMax').value); const count = Number($('#robotCount').value); if (!Number.isFinite(max) || max <= 0 || max > 1e12 || !Number.isInteger(count) || count < 1 || count > 100) return toast('Check the notional and trade-count limits.'); if (robotTimer) return; const seconds = Number($('#robotInterval').value); $('#robotState').textContent = `Monitoring armed: ${seconds}-second scan cycle. Waiting for verified market feed; live trading remains OFF.`; start.disabled = true; stop.disabled = false; scan(); robotTimer = window.setInterval(scan, seconds * 1000); });
    stop.addEventListener('click', () => { if (robotTimer) window.clearInterval(robotTimer); robotTimer = null; start.disabled = false; stop.disabled = true; $('#robotState').textContent = 'Market monitoring stopped. No orders were placed.'; });
  } else if (view === 'mining') {
    content.innerHTML = `<div class="panel"><h3>Global Pilgrim Mining · PGC</h3><p class="muted">Mining rewards, staking records, validators and blockchain transactions will be shown here when the MINPO PGC network and node infrastructure are deployed and independently verifiable.</p><div class="notice">No mining rewards or staking returns are generated by this starter project. Avoid promising guaranteed returns.</div></div>`;
  } else if (view === 'command') {
    content.innerHTML = `<div class="notice">AUTHORISATION & SIGNAL LIMITS: this workspace only displays information from devices, networks, cameras and data feeds that you own or are authorised to administer. No nearby-device scanning, satellite interception, SIM tracking, ATM access or covert surveillance is performed. No signal can be guaranteed uninterrupted.</div>
      <div class="command-toolbar"><span class="command-live"><i></i> LOCAL CONSOLE · CONNECTORS OFFLINE</span><button class="small-btn" id="cmdMax">Maximise</button><button class="small-btn" id="cmdMin">Minimise</button><button class="small-btn" id="cmdReset">Restore layout</button></div>
      <div class="command-grid" id="commandGrid">
        <section class="command-pane" id="pane-threat"><header><b>01 · SECURITY OPERATIONS</b><span>DEFENSIVE</span></header><div class="command-screen"><div class="screen-line"><i class="green-dot"></i> Endpoint protection: awaiting connector</div><div class="screen-line"><i class="amber-dot"></i> IDS / IPS: not configured</div><div class="screen-line"><i class="amber-dot"></i> Firewall events: no feed</div><div class="screen-line"><i class="amber-dot"></i> Access control / door sensors: no feed</div><div class="screen-line"><i class="amber-dot"></i> Perimeter / vehicle / traffic sensors: no feed</div><div class="screen-line"><i class="amber-dot"></i> Weather / lightning / radar: no feed</div></div><p class="muted">Alerts, severity, timestamps and evidence will appear after approved EDR, firewall, IDS/IPS and sensor integrations are connected.</p></section>
        <section class="command-pane" id="pane-device"><header><b>02 · DEVICE & NETWORK INVENTORY</b><span>MANUAL INVENTORY</span></header><form id="deviceForm" class="field-grid"><label class="field">Device / asset name<input id="deviceName" required maxlength="100" placeholder="Office router"></label><label class="field">Device type<select id="deviceType"><option>Router</option><option>Switch</option><option>Firewall</option><option>Computer / server</option><option>Phone</option><option>Camera / NVR</option><option>Access-control panel</option><option>Radio / TV receiver</option><option>Sensor / IoT</option><option>Other</option></select></label><label class="field">IP address<input id="deviceIp" placeholder="192.168.1.1"></label><label class="field">Network / VLAN<input id="deviceNetwork" placeholder="Office LAN"></label><label class="field">Gateway / proxy<input id="deviceGateway" placeholder="Gateway address (optional)"></label><label class="field">API / management URL<input id="deviceApi" placeholder="https://device.example (optional)"></label><label class="field">Serial / asset ID<input id="deviceSerial" placeholder="Asset tag (optional)"></label><label class="field">OS / firmware<input id="deviceOs" placeholder="Vendor and version"></label><div class="action-row"><button class="small-btn primary" type="submit">Add to local inventory</button></div></form><div id="deviceList" class="robot-log">No inventory records added in this browser.</div><p class="muted">IP, gateway, API and serial values are shown only when entered or supplied by an authorised connector. Hardware CPU, RAM, storage and motherboard details require an installed endpoint agent or device-management API; this page cannot read arbitrary devices.</p></section>
        <section class="command-pane" id="pane-satellite"><header><b>03 · SATELLITE / CAMERA / GEO MONITOR</b><span>NO LIVE FEED</span></header><div class="video-placeholder"><div class="video-crosshair">＋</div><b>LIVE VIDEO DISPLAY · 1920 × 1080 TARGET</b><small>Awaiting authorised imagery or camera provider</small><span>NO STREAM CONNECTED</span></div><div class="field-grid"><label class="field">Provider / camera feed URL<input id="streamUrl" placeholder="HTTPS / RTSP gateway (provider supplied)"></label><label class="field">Feed label<input id="streamLabel" placeholder="Facility perimeter camera"></label></div><div class="action-row"><button class="small-btn" id="saveFeed">Save feed reference</button><button class="small-btn" id="openFeed">Open authorised feed</button></div><p class="muted" id="feedStatus">Satellite imagery is normally delayed or task-scheduled; continuous live HD satellite video is not generally available as an unrestricted feed. A camera stream needs a compatible network and credentials.</p></section>
        <section class="command-pane" id="pane-comms"><header><b>04 · RADIO / TELEVISION / TELEPHONE</b><span>HARDWARE REQUIRED</span></header><div class="dash-grid"><div class="dash-card"><small>RADIO</small><strong>Receiver required</strong><p>AM / FM / LW / MW / SW / HF / VHF / UHF / DAB / DAB+ / SDR</p></div><div class="dash-card"><small>TELEVISION</small><strong>Tuner required</strong><p>Terrestrial DVB-T/T2, satellite DVB-S/S2, cable or authorised IP TV</p></div><div class="dash-card"><small>TELEPHONE</small><strong>Telephony provider</strong><p>SIM/eSIM handset or approved SIP / PBX gateway</p></div></div><div class="field-grid"><label class="field">Local station / channel<input id="stationName" placeholder="Station name or channel number"></label><label class="field">Receiver / tuner<input id="receiverType" placeholder="USB SDR, FM tuner, DVB-T2…"></label></div><div class="action-row"><button class="small-btn" id="saveStation">Save receiver note</button></div><p class="muted" id="stationStatus">No tuner hardware detected by this web page. Local broadcast reception without internet requires an antenna and compatible radio/TV tuner; international channels may require a licensed satellite or streaming subscription.</p></section>
        <section class="command-pane" id="pane-actions"><header><b>05 · INCIDENT RESPONSE PLAYBOOK</b><span>SAFE ACTIONS</span></header><div class="command-actions"><button class="small-btn" data-response="isolate">Isolate an authorised managed endpoint</button><button class="small-btn" data-response="block">Block an IP on your managed firewall</button><button class="small-btn" data-response="revoke">Revoke sessions and rotate credentials</button><button class="small-btn" data-response="evidence">Preserve logs and evidence</button></div><div class="robot-log" id="responseLog">Select a playbook to view the safe response checklist. No network action is executed by this demo.</div><p class="muted">There are no destructive payloads or secret damage codes. Actual isolation and blocking require authenticated EDR/firewall APIs, role checks, approval and audit logging.</p></section>
        <section class="command-pane" id="pane-components"><header><b>06 · HARDWARE & PROTOCOL REFERENCE</b><span>REFERENCE CATALOGUE</span></header><details><summary>Radio receiver / transmitter architecture</summary><p class="muted">Antenna, matching network, balun, RF tuner, LNA, RF filters, synthesiser, PLL, oscillator, mixer, IF amplifier, AGC, AM/FM/SSB demodulator, ADC/DAC, channel decoder, error correction, stereo/RDS decoder, squelch, DSP, audio codec/amplifier, speaker, SDR, spectrum analyser, telemetry, radio-over-IP gateway, duplexer, transmit/receive switch, RF driver and power amplifier. Transmit functions require licensed frequencies and compliant equipment.</p></details><details><summary>Telephone / smartphone architecture</summary><p class="muted">Display and touch digitiser; CPU / SoC / GPU / DSP / NPU; RAM / flash / secure element; cellular modem and baseband; RF transceiver and front-end; cellular, Wi-Fi, Bluetooth, GNSS and NFC antennas; SIM/eSIM interface; microphone, earpiece, speaker and audio codec; cameras and image sensors; accelerometer, gyroscope, compass, proximity, light and biometric sensors; USB-C, battery, charging controller, power management and thermal sensors.</p></details><details><summary>Television / display architecture</summary><p class="muted">Mainboard, SoC, CPU, GPU, video processor, DSP, MCU, RAM, flash storage, display controller, panel driver, LCD/OLED/AMOLED panel, backlight where applicable, audio processor, tuner/demodulator, HDMI, USB, Ethernet, Wi-Fi, Bluetooth, CI/conditional-access slot where supported, power supply and thermal management.</p></details><details><summary>Network / security / facility sensors</summary><p class="muted">Routers, switches, firewalls, WAF, VPN gateways, IDS/IPS, endpoint detection, SIEM, smart-card readers, door contacts, access-control panels, gate sensors, perimeter detection, underwater sensors, ground-penetrating radar, weather radar, lightning detectors, traffic counters, vehicle trackers, toll systems and industrial condition-monitoring sensors. Each requires its own authorised controller, protocol and integration.</p></details><details><summary>Device telemetry fields</summary><p class="muted">Asset name, type, owner, site, IP, MAC (where lawfully collected), VLAN, gateway, DNS, proxy, API endpoint, serial/asset number, OS/firmware, CPU, RAM, ROM/flash, drive capacity, health, last-seen timestamp, source connector and confidence. Never store passwords, private keys or SIM secrets in inventory notes.</p></details></section>
      </div>
      <section class="command-pane subscription-directory">
        <header><b>03 · GLOBAL PILGRIM SUBSCRIPTION DIRECTORY</b><span>PROVIDER CATALOGUE</span></header>
        <p class="muted">Directory of providers and service categories for evaluation. Listing a provider does not mean Global Pilgrim has an account, contract, coverage, API access or active subscription. Confirm availability, pricing, licensing and service terms directly with each provider.</p>
        <label class="field">Search providers or services<input id="subscriptionSearch" type="search" placeholder="Search Starlink, MTN, cloud, VPN, GPS..."></label>
        <div class="subscription-groups" id="subscriptionGroups">
          <details open data-subgroup><summary>Satellite internet</summary><p>Starlink · OneWeb · Eutelsat · Viasat · HughesNet · SES · Intelsat · Yahsat · Avanti Communications · Arabsat · Inmarsat · Iridium · Globalstar · Amazon Project Kuiper</p></details>
          <details data-subgroup><summary>Satellite television</summary><p>DStv · GOtv · StarTimes · NIGCOMSAT FreeTV · Sky · DIRECTV · Dish Network · Canal+ · Tata Play · Zee TV · Airtel Digital TV</p></details>
          <details data-subgroup><summary>Mobile telecommunications</summary><p>MTN Nigeria · Airtel Nigeria · Globacom Glo · T2 Nigeria · Vodafone · Orange · T-Mobile · Verizon · AT&amp;T · O2 · Etisalat · Zain · Safaricom · MTN Group</p></details>
          <details data-subgroup><summary>Internet and broadband technologies</summary><p>Fibre optic · Wireless broadband · Fixed Wireless Access · 3G · 4G · 5G · LTE · Public Wi-Fi · Private Wi-Fi · Enterprise Internet · Dedicated leased line · VSAT · Satellite broadband · Microwave internet · Point-to-point · Point-to-multipoint · Ethernet · MPLS · SD-WAN · VPN · Cloud networking · Data-centre connectivity · International roaming</p></details>
          <details data-subgroup><summary>Internet service providers and backbone operators</summary><p>MainOne · WIOCC · Tizeti · ipNX · Spectranet · FiberOne · NTT · Lumen Technologies · Liquid Intelligent Technologies · Orange Business</p></details>
          <details data-subgroup><summary>Satellite navigation systems</summary><p>GPS · GLONASS · Galileo · BeiDou · QZSS · NavIC · SBAS</p></details>
          <details data-subgroup><summary>Satellite phones and emergency communications</summary><p>Iridium · Thuraya · Inmarsat · Globalstar · Skylo · Garmin inReach · SPOT · ZOLEO · BGAN · IsatPhone · Iridium Certus · Thuraya IP+</p></details>
          <details data-subgroup><summary>Satellite broadcasting and radio transmission</summary><p>NIGCOMSAT · Intelsat · SES · Eutelsat · Arabsat · AsiaSat · Amos · Hispasat · Telesat · ABS · Yahsat · Rascom · Avanti Communications</p></details>
          <details data-subgroup><summary>Live streaming and internet television</summary><p>YouTube Premium · YouTube TV · Netflix · Amazon Prime Video · Disney+ · Showmax · Apple TV+ · Hulu · Paramount+ · Peacock · Twitch · Vimeo · Dailymotion · TikTok LIVE · Facebook Live · Instagram Live · Zoom · Microsoft Teams · Google Meet</p></details>
          <details data-subgroup><summary>Cloud computing and server networks</summary><p>Amazon Web Services (AWS) · Microsoft Azure · Google Cloud · Cloudflare · Oracle Cloud · IBM Cloud · DigitalOcean · Hostinger · Vercel · Netlify · Akamai · Fastly · OVHcloud · Hetzner · Vultr · Supabase · Firebase · MongoDB Atlas</p></details>
          <details data-subgroup><summary>Network security and private communication</summary><p>Cisco Secure · Fortinet · Palo Alto Networks · Check Point · Sophos · CrowdStrike · Zscaler · NordVPN · ExpressVPN · Proton VPN · OpenVPN · WireGuard · Cloudflare Zero Trust · Microsoft Defender · Google Workspace Security</p></details>
          <details data-subgroup><summary>Satellite orbit and communication technologies</summary><p>GEO · MEO · LEO · Satellite constellations · Ground stations · Satellite gateways · VSAT terminals · Satellite dishes · Transponders · Ku-band · Ka-band · C-band · L-band · S-band · X-band · E-band · Optical satellite links</p></details>
          <details data-subgroup><summary>Network infrastructure and signal equipment</summary><p>Undersea fibre-optic cables · Terrestrial fibre networks · Microwave transmission · RF transmission · Cellular towers · 5G base stations · 4G LTE base stations · Routers · Switches · Modems · Gateways · Antennas · Repeaters · Signal amplifiers · Network monitoring systems</p></details>
          <details data-subgroup><summary>Global Pilgrim subscription and API categories</summary><p>Satellite internet · Mobile data · Fibre internet · Satellite communications · Navigation data · Market data · Financial news feeds · Real-time exchange data · DNS · Cloud hosting · Server hosting · VPN · Cybersecurity · Network monitoring · SMS gateway · Email gateway · Voice gateway · USSD gateway · API access · CDN · Backup and storage</p></details>
        </div>
        <div class="notice">Subscription workflow: record provider, service, account owner, contract reference, billing cycle, renewal date, coverage region, support contact and API status. Do not store provider passwords or API secrets in browser storage. Actual subscription purchase and activation require the provider's authorised onboarding process.</div>
      </section>
      <section class="command-pane battery-reference">
        <header><b>04 · PHONE POWER & BATTERY COMPONENTS</b><span>HARDWARE REFERENCE</span></header>
        <p>Lithium-ion battery — stores electrical energy. Lithium-polymer battery — stores electrical energy in a pouch-cell format. Battery management system (BMS) — monitors cell voltage, temperature, current, balancing and protection. Charging IC — manages safe charging and charge-state control. These are hardware reference entries; the dashboard cannot inspect or control a phone's internal battery without a supported device-management interface.</p>
      </section>`; 
    const grid = $('#commandGrid');
    $('#cmdMax').addEventListener('click', () => { grid.classList.add('command-max'); grid.classList.remove('command-min'); });
    $('#cmdMin').addEventListener('click', () => { grid.classList.add('command-min'); grid.classList.remove('command-max'); });
    $('#cmdReset').addEventListener('click', () => grid.classList.remove('command-max','command-min'));
    $('#subscriptionSearch').addEventListener('input', e => {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll('#subscriptionGroups [data-subgroup]').forEach(group => {
        group.hidden = !!q && !group.textContent.toLowerCase().includes(q);
        if (q && !group.hidden) group.open = true;
      });
    });
    const readDevices = () => { try { return JSON.parse(localStorage.getItem('gpb_command_devices') || '[]'); } catch { return []; } };
    const drawDevices = () => { const rows = readDevices(); $('#deviceList').innerHTML = rows.length ? rows.map((d,i)=>`<div class="device-row"><b>${escapeHtml(d.name)}</b> · ${escapeHtml(d.type)} · IP ${escapeHtml(d.ip||'not supplied')} · ${escapeHtml(d.network||'network not supplied')}<small>Gateway: ${escapeHtml(d.gateway||'—')} · API: ${escapeHtml(d.api||'—')} · Serial: ${escapeHtml(d.serial||'—')} · ${escapeHtml(d.os||'OS unknown')}</small><button class="small-btn" data-remove-device="${i}">Remove</button></div>`).join('') : 'No inventory records added in this browser.'; };
    drawDevices();
    $('#deviceForm').addEventListener('submit', e => { e.preventDefault(); const rows=readDevices(); rows.push({name:$('#deviceName').value.trim(),type:$('#deviceType').value,ip:$('#deviceIp').value.trim(),network:$('#deviceNetwork').value.trim(),gateway:$('#deviceGateway').value.trim(),api:$('#deviceApi').value.trim(),serial:$('#deviceSerial').value.trim(),os:$('#deviceOs').value.trim()}); localStorage.setItem('gpb_command_devices',JSON.stringify(rows)); e.target.reset(); drawDevices(); toast('Saved to this browser only.'); });
    $('#deviceList').addEventListener('click', e => { const i=e.target.dataset.removeDevice; if(i!==undefined){const rows=readDevices();rows.splice(Number(i),1);localStorage.setItem('gpb_command_devices',JSON.stringify(rows));drawDevices();} });
    $('#saveFeed').addEventListener('click',()=>{const u=$('#streamUrl').value.trim();if(!u)return toast('Enter a provider-supplied feed URL.');localStorage.setItem('gpb_command_feed',JSON.stringify({url:u,label:$('#streamLabel').value.trim()}));$('#feedStatus').textContent='Feed reference saved locally. No connection or video has been verified.';});
    $('#openFeed').addEventListener('click',()=>{const u=$('#streamUrl').value.trim();try{const x=new URL(u);if(!['https:','http:'].includes(x.protocol))throw Error();window.open(x.href,'_blank','noopener,noreferrer');}catch{$('#feedStatus').textContent='Enter a valid HTTPS/HTTP provider URL. RTSP streams need a compatible native player or gateway.';}});
    $('#saveStation').addEventListener('click',()=>{localStorage.setItem('gpb_command_station',JSON.stringify({station:$('#stationName').value.trim(),receiver:$('#receiverType').value.trim()}));$('#stationStatus').textContent='Receiver note saved locally. No radio or television signal has been tuned.';});
    const responses={isolate:'1. Confirm device ownership and business impact. 2. Capture hostname, IP, user and alert evidence. 3. Use your authorised EDR or network controller to quarantine the endpoint. 4. Verify isolation and document approval. 5. Reimage/restore only after investigation.',block:'1. Validate the source IP and preserve logs. 2. Check for shared/NAT addresses and business impact. 3. Submit a time-limited deny rule through your managed firewall. 4. Verify the rule and monitor false positives. 5. Record approver and expiry.',revoke:'1. Revoke active sessions and tokens in the identity provider. 2. Reset affected credentials using a trusted device. 3. Enable MFA/passkeys. 4. Rotate exposed API secrets in the provider console. 5. Review sign-in logs.',evidence:'1. Preserve original logs and timestamps. 2. Export relevant firewall, endpoint and identity events. 3. Record hashes and chain of custody. 4. Restrict access to evidence. 5. Escalate to your incident-response team.'};
    content.querySelectorAll('[data-response]').forEach(b=>b.addEventListener('click',()=>$('#responseLog').textContent=responses[b.dataset.response]));
  } else if (view === 'support') {
    content.innerHTML = `<div class="panel"><h3>Contact customer support</h3><form id="supportForm"><label class="field">Subject<input id="supportSubject" maxlength="140" required placeholder="How can we help?"></label><label class="field" style="margin-top:12px">Message<textarea id="supportMessage" maxlength="5000" required placeholder="Describe your question or complaint"></textarea></label><div class="action-row"><button class="small-btn primary" type="submit">Send secure message</button></div></form><p class="muted" id="supportStatus"></p><p class="muted">Support notification address: <a href="mailto:pilgrimshares@gmail.com">pilgrimshares@gmail.com</a>. Automated email forwarding must be configured before launch.</p></div>`;
    $('#supportForm').addEventListener('submit', async e => { e.preventDefault(); try { await api('/api/support/messages',{method:'POST',body:JSON.stringify({subject:$('#supportSubject').value,message:$('#supportMessage').value})}); $('#supportStatus').textContent='Your message has been recorded.'; $('#supportForm').reset(); } catch(err) { $('#supportStatus').textContent=err.message; } });
  } else if (view === 'admin') {
    content.innerHTML = '<div class="panel"><h3>Loading administrator overview…</h3></div>';
    api('/api/admin/overview').then(data => {
      adminData=data;
      content.innerHTML = `<div class="dash-grid"><div class="dash-card"><small>RECENT CUSTOMER PROFILES</small><strong>${data.customers.length}</strong><p>Latest 100 profiles</p></div><div class="dash-card"><small>RECENT JOURNAL ENTRIES</small><strong>${data.journals.length}</strong><p>Latest 100 journals</p></div><div class="dash-card"><small>RECONCILIATION EXCEPTIONS</small><strong>${data.reconciliation.length}</strong><p>Require review</p></div></div><div class="panel"><h3>Customer management</h3><table class="data-table"><thead><tr><th>NAME</th><th>EMAIL</th><th>KYC</th><th>CREATED</th></tr></thead><tbody>${data.customers.map(c=>`<tr><td>${escapeHtml(c.full_name)}</td><td>${escapeHtml(c.email)}</td><td>${escapeHtml(c.kyc_status)}</td><td>${new Date(c.created_at).toLocaleDateString()}</td></tr>`).join('')}</tbody></table></div><div class="panel"><h3>Journal activity</h3><table class="data-table"><thead><tr><th>REFERENCE</th><th>DESCRIPTION</th><th>STATUS</th><th>DATE</th></tr></thead><tbody>${data.journals.map(j=>`<tr><td>${escapeHtml(j.reference_id)}</td><td>${escapeHtml(j.description)}</td><td>${escapeHtml(j.status)}</td><td>${new Date(j.created_at).toLocaleString()}</td></tr>`).join('')}</tbody></table></div><div class="panel"><h3>Reconciliation exceptions</h3>${data.reconciliation.length ? data.reconciliation.map(r=>`<p class="muted">${escapeHtml(r.provider)} · ${escapeHtml(r.reference)} · ${escapeHtml(r.status)}</p>`).join('') : '<p class="muted">No outstanding exceptions in the latest records.</p>'}</div>`;
    }).catch(err => { content.innerHTML=`<div class="panel"><p class="muted">${escapeHtml(err.message)}</p></div>`; });
  }
}

// Supabase password recovery links return with a recovery session; expose a new-password prompt.
if (location.search.includes('recovery=1')) {
  setTimeout(() => {
    if (!supabase) return;
    const next = prompt('Enter a new password (at least 12 characters):');
    if (next && next.length >= 12) supabase.auth.updateUser({ password: next }).then(({error}) => toast(error ? error.message : 'Password updated.'));
  }, 700);
}
init();
