// FTP Files - ScriptRunner Cloud Script Fragment (Web Panel) proof of concept.
//
// What it shows: the UX of option E (panel + button + credentials), reading the case number from the
// issue through the Adaptavist Bridge. What it does NOT do: call any credentials API. The "backend"
// below is a mock that returns fake values. No secret, tenant, API URL or customer data is in this file.
//
// The case-number field is found by name (CASE_FIELD_NAME) through the bridge, so no site-specific ID is
// hard-coded. Optional query parameters (only where the page URL is visible to the script):
//   ?caseField=customfield_NNNNN   use this field ID instead of the name lookup
//   ?demo=1                        local preview outside Jira (fake issue context, no Jira call)
(function () {
  'use strict';

  var CASE_FIELD_NAME = 'Case ID';
  var params = new URLSearchParams(window.location.search);
  var CASE_FIELD = params.get('caseField') || '';
  var DEMO = params.get('demo') === '1';
  // POC validation only; the real case-number format is still to be confirmed.
  var CASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
  var FIELD_ID_PATTERN = /^customfield_\d{1,8}$/;

  var el = function (id) { return document.getElementById(id); };
  var issueKey = null;
  var projectKey = null;

  function diag(text) {
    var li = document.createElement('li');
    li.textContent = new Date().toISOString().substr(11, 8) + '  ' + text;
    el('diag-list').appendChild(li);
  }

  function addRow(parent, label, value, opts) {
    opts = opts || {};
    var row = document.createElement('div');
    row.className = 'row';
    var l = document.createElement('span');
    l.className = 'label';
    l.textContent = label;
    var v = document.createElement('span');
    v.className = 'value';
    row.appendChild(l);
    row.appendChild(v);
    if (opts.secret) {
      v.textContent = '••••••••••••';
      var show = document.createElement('button');
      show.className = 'btn small';
      show.textContent = 'Show';
      show.addEventListener('click', function () {
        var hidden = show.textContent === 'Show';
        v.textContent = hidden ? value : '••••••••••••';
        show.textContent = hidden ? 'Hide' : 'Show';
      });
      row.appendChild(show);
    } else if (opts.link) {
      var a = document.createElement('a');
      a.href = value;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = value;
      v.appendChild(a);
    } else {
      v.textContent = value;
    }
    if (opts.copy !== false && navigator.clipboard) {
      var copy = document.createElement('button');
      copy.className = 'btn small';
      copy.textContent = 'Copy';
      copy.addEventListener('click', function () {
        navigator.clipboard.writeText(value).then(
          function () { copy.textContent = 'Copied'; },
          function () { copy.textContent = 'Copy blocked'; diag('Clipboard blocked inside the iframe'); });
      });
      row.appendChild(copy);
    }
    parent.appendChild(row);
  }

  function showResult(title, build) {
    el('result-title').textContent = title;
    var body = el('result-body');
    while (body.firstChild) body.removeChild(body.firstChild);
    build(body);
    el('intro').hidden = true;
    el('result').hidden = false;
  }

  function showError(message) {
    showResult('FTP credentials for ' + (issueKey || '?'), function (body) {
      var p = document.createElement('p');
      p.className = 'error';
      p.textContent = 'Getting FTP credentials failed: ' + message;
      body.appendChild(p);
    });
  }

  // ---- Context -------------------------------------------------------------------------------------

  // POC diagnostics: list what the bridge exposes (names and types only, values only for small scalars).
  function describe(obj, depth) {
    if (obj === null || obj === undefined) return String(obj);
    var t = typeof obj;
    if (t === 'function') return 'fn';
    if (t !== 'object') return t === 'string' ? JSON.stringify(obj.slice(0, 40)) : String(obj);
    if (depth <= 0) return '{…}';
    var keys = [];
    try { keys = Object.keys(obj).slice(0, 25); } catch (e) { return '{?}'; }
    return '{' + keys.map(function (k) { return k + ':' + describe(obj[k], depth - 1); }).join(', ') + '}';
  }

  function dumpBridge() {
    var names = [];
    try { names = Object.keys(window).filter(function (k) { return /adaptavist|bridge|^AP$/i.test(k); }); } catch (e) { /* ignore */ }
    diag('Globals: ' + (names.join(', ') || 'none') + '; AdaptavistBridge by name: ' + describe(getBridge(), 1));
    names.forEach(function (n) { diag(n + ' = ' + describe(window[n], 2)); });
  }

  function findIssueContext() {
    var c = window.AdaptavistBridgeContext;
    var cands = [c && c.context, c, c && c.context && c.context.extension, c && c.extension];
    for (var i = 0; i < cands.length; i++) {
      var x = cands[i];
      if (!x) continue;
      var key = x.issueKey || (x.issue && x.issue.key);
      if (key) return { issueKey: key, projectKey: x.projectKey || (x.project && x.project.key), location: x.location };
    }
    return null;
  }

  // The bridge may be a top-level const (not a window property), so look it up by name too.
  function getBridge() {
    /* global AdaptavistBridge */
    try { if (typeof AdaptavistBridge !== 'undefined') return AdaptavistBridge; } catch (e) { /* ignore */ }
    return window.AdaptavistBridge || null;
  }

  var BRIDGE_URL = 'https://assets.hydrogen.sagittarius.connect.product.adaptavist.com/public/js/bridge.js';
  var bridgeInjected = false;

  function injectBridge() {
    if (bridgeInjected) return;
    bridgeInjected = true;
    diag('AdaptavistBridge missing after 2 s: loading bridge.js');
    var s = document.createElement('script');
    s.src = BRIDGE_URL;
    s.onload = function () { diag('bridge.js loaded; AdaptavistBridge: ' + describe(getBridge(), 1)); };
    s.onerror = function () { diag('bridge.js failed to load (CSP or network)'); };
    document.head.appendChild(s);
  }

  function waitForBridge(timeoutMs) {
    return new Promise(function (resolve, reject) {
      var start = Date.now();
      (function poll() {
        if (!getBridge() && Date.now() - start > 2000) injectBridge();
        var ctx = getBridge() ? findIssueContext() : null;
        if (ctx) return resolve(ctx);
        if (Date.now() - start > timeoutMs) {
          dumpBridge();
          return reject(new Error('Adaptavist Bridge context not available'));
        }
        setTimeout(poll, 100);
      })();
    });
  }

  function loadContext() {
    if (DEMO) {
      diag('Demo mode: fake context, no Jira call');
      return Promise.resolve({ issueKey: 'DEMO-1', projectKey: 'DEMO', location: 'local preview' });
    }
    return waitForBridge(8000);
  }

  // ---- Jira read (as the viewing user, through the bridge) -----------------------------------------

  function parseBody(res) {
    // The bridge docs don't specify the response shape: accept a string, a parsed object, or {body}.
    if (res == null) return null;
    if (typeof res === 'string') return JSON.parse(res);
    if (res.body !== undefined) return typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
    return res;
  }

  function bridgeGet(url) {
    return Promise.resolve(getBridge().request({ url: url, type: 'GET' })).then(parseBody);
  }

  function resolveCaseField() {
    if (DEMO || CASE_FIELD) return Promise.resolve(CASE_FIELD);
    var url = '/rest/api/3/field/search?type=custom&maxResults=50&query=' + encodeURIComponent(CASE_FIELD_NAME);
    return bridgeGet(url).then(function (data) {
      var hits = ((data && data.values) || []).filter(function (f) { return f.name === CASE_FIELD_NAME; });
      if (hits.length !== 1) throw new Error('Expected exactly one field named "' + CASE_FIELD_NAME + '", found ' + hits.length);
      CASE_FIELD = hits[0].id;
      diag('Field "' + CASE_FIELD_NAME + '" resolved to ' + CASE_FIELD);
      return CASE_FIELD;
    });
  }

  function readCaseId() {
    if (DEMO) return Promise.resolve('00123456');
    var url = '/rest/api/3/issue/' + encodeURIComponent(issueKey) + '?fields=' + encodeURIComponent(CASE_FIELD);
    return bridgeGet(url).then(function (data) {
      var value = data && data.fields ? data.fields[CASE_FIELD] : null;
      diag('Read ' + CASE_FIELD + ' through the bridge: ' + (value ? 'value present' : 'empty'));
      return value == null ? '' : String(value).trim();
    });
  }

  // ---- Mock backend --------------------------------------------------------------------------------
  // Stands in for the proxy + Logic App. A real backend would receive ONLY the issue key, check the
  // user, read the case number from Jira itself and call the API. That user check is what this
  // architecture cannot do (no signed context token from the bridge).

  function randomString(len) {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    var bytes = new Uint32Array(len);
    window.crypto.getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
    return out;
  }

  function mockBackend(caseId) {
    return new Promise(function (resolve) {
      setTimeout(function () {
        var expiry = new Date(Date.now() + 24 * 3600 * 1000);
        resolve({
          IsSuccess: true,
          Credentials: {
            UserName: 'MOCK_Jira_' + caseId + '_' + randomString(6),
            PassWord: 'MOCK-' + randomString(16),
            Url: 'https://ftp.example.invalid/mock'
          },
          ExpiresAt: expiry.toISOString().replace(/\.\d{3}Z$/, 'Z')
        });
      }, 600);
    });
  }

  // ---- Flow ----------------------------------------------------------------------------------------

  function getCredentials() {
    var btn = el('get-btn');
    btn.disabled = true;
    btn.textContent = 'Loading…';
    readCaseId()
      .then(function (caseId) {
        if (!caseId) throw new Error('Case ID is empty on this issue');
        if (!CASE_ID_PATTERN.test(caseId)) throw new Error('Case ID has an unexpected format');
        diag('Case ID passed POC validation; calling MOCK backend');
        return mockBackend(caseId);
      })
      .then(function (r) {
        if (!r || r.IsSuccess !== true || !r.Credentials) throw new Error('Credentials service returned an error');
        showResult('FTP credentials for ' + issueKey + ' (MOCK)', function (body) {
          addRow(body, 'Username', r.Credentials.UserName);
          addRow(body, 'Password', r.Credentials.PassWord, { secret: true });
          addRow(body, 'FTP link', r.Credentials.Url, { link: true, copy: false });
          addRow(body, 'Expires (UTC)', r.ExpiresAt, { copy: false });
        });
      })
      .catch(function (e) {
        diag('Error: ' + e.message);
        showError(e.message);
      })
      .then(function () {
        btn.disabled = false;
        btn.textContent = 'Get FTP credentials';
      });
  }

  function init() {
    el('get-btn').addEventListener('click', getCredentials);
    el('close-btn').addEventListener('click', function () {
      el('result').hidden = true;
      el('intro').hidden = false;
    });

    if (CASE_FIELD && !FIELD_ID_PATTERN.test(CASE_FIELD)) {
      el('ctx').textContent = 'Configuration error: invalid caseField parameter.';
      diag('Invalid caseField parameter');
      return;
    }

    loadContext()
      .then(function (ctx) {
        issueKey = ctx.issueKey;
        projectKey = ctx.projectKey || '?';
        diag('Context: issue ' + issueKey + ', project ' + projectKey + ', location ' + (ctx.location || '?'));
        return resolveCaseField().then(function () {
          el('ctx').textContent = 'Issue ' + issueKey + ' (project ' + projectKey + ')';
          el('get-btn').disabled = false;
        });
      })
      .catch(function (e) {
        el('ctx').textContent = 'Panel could not start: ' + e.message + (DEMO ? '' : '. Use ?demo=1 to preview outside Jira.');
        diag(e.message);
      });
  }

  // The panel markup may be injected after this script loads: wait until it is there.
  (function waitForMarkup(tries) {
    if (el('get-btn')) return init();
    if (tries > 50) return;
    setTimeout(function () { waitForMarkup(tries + 1); }, 100);
  })(0);
})();
