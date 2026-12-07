// FTP Files - ScriptRunner Cloud Script Fragment (Web Panel) proof of concept.
//
// What it shows: the UX of option E (panel + button + credentials), reading the case number from the
// issue through the Adaptavist Bridge. What it does NOT do: call any credentials API. The "backend"
// below is a mock that returns fake values. No secret, tenant, API URL or customer data is in this file.
//
// Configuration comes from the fragment URL's query string, so the page itself stays generic:
//   ?caseField=customfield_NNNNN   custom field holding the case number (required)
//   ?demo=1                        local preview outside Jira (fake issue context, no Jira call)
(function () {
  'use strict';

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

  function waitForBridge(timeoutMs) {
    return new Promise(function (resolve, reject) {
      var start = Date.now();
      (function poll() {
        var ctx = window.AdaptavistBridgeContext && window.AdaptavistBridgeContext.context;
        if (window.AdaptavistBridge && ctx && ctx.issueKey) return resolve(ctx);
        if (Date.now() - start > timeoutMs) return reject(new Error('Adaptavist Bridge context not available'));
        setTimeout(poll, 100);
      })();
    });
  }

  function loadContext() {
    if (DEMO) {
      diag('Demo mode: fake context, no Jira call');
      return Promise.resolve({ issueKey: 'DEMO-1', projectKey: 'DEMO', location: 'local preview' });
    }
    return waitForBridge(5000);
  }

  // ---- Jira read (as the viewing user, through the bridge) -----------------------------------------

  function parseBody(res) {
    // The bridge docs don't specify the response shape: accept a string, a parsed object, or {body}.
    if (res == null) return null;
    if (typeof res === 'string') return JSON.parse(res);
    if (res.body !== undefined) return typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
    return res;
  }

  function readCaseId() {
    if (DEMO) return Promise.resolve('00123456');
    var url = '/rest/api/3/issue/' + encodeURIComponent(issueKey) + '?fields=' + encodeURIComponent(CASE_FIELD);
    return Promise.resolve(window.AdaptavistBridge.request({ url: url, type: 'GET' })).then(function (res) {
      var data = parseBody(res);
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

  el('get-btn').addEventListener('click', getCredentials);
  el('close-btn').addEventListener('click', function () {
    el('result').hidden = true;
    el('intro').hidden = false;
  });

  if (!DEMO && !FIELD_ID_PATTERN.test(CASE_FIELD)) {
    el('ctx').textContent = 'Configuration error: add ?caseField=customfield_NNNNN to the fragment URL.';
    diag('Missing or invalid caseField parameter');
    return;
  }

  loadContext().then(function (ctx) {
    issueKey = ctx.issueKey;
    projectKey = ctx.projectKey || '?';
    el('ctx').textContent = 'Issue ' + issueKey + ' (project ' + projectKey + ')';
    diag('Context: issue ' + issueKey + ', project ' + projectKey + ', location ' + (ctx.location || '?'));
    el('get-btn').disabled = false;
  }, function (e) {
    el('ctx').textContent = 'Not running inside a Jira issue (' + e.message + '). Use ?demo=1 to preview.';
    diag(e.message);
  });
})();
