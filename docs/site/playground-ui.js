(function () {
  var ta = document.getElementById('pg-src');
  var out = document.getElementById('pg-out');
  var status = document.getElementById('pg-status');
  if (!ta || !out) return;
  var runBtn = document.getElementById('pg-run');
  var checkBtn = document.getElementById('pg-check');
  var resetBtn = document.getElementById('pg-reset');
  var initial = ta.value;
  var examplesSel = document.getElementById('pg-examples');
  var examplesEl = document.getElementById('pg-examples-json');
  var examples = {};
  if (examplesEl) {
    try {
      examples = JSON.parse(examplesEl.textContent);
    } catch (e) {
      examples = {};
    }
  }
  if (examplesSel) {
    examplesSel.addEventListener('change', function () {
      var id = examplesSel.value;
      if (!id || !examples[id]) return;
      ta.value = examples[id];
      out.textContent = 'Example loaded. Press Run.';
      setStatus('');
      ta.focus();
      examplesSel.value = '';
    });
  }

  function fmt(diags) {
    return diags
      .map(function (d) {
        return (
          d.line + ':' + d.column + ': ' + d.severity + '[' + d.code + ']: ' + d.title +
          '\n  cause: ' + d.cause +
          '\n  fix: ' + d.fix
        );
      })
      .join('\n');
  }

  function setStatus(text) {
    if (status) status.textContent = text;
  }

  function doCheck() {
    if (!window.SetuPlayground) {
      out.textContent = 'the playground bundle did not load';
      return;
    }
    try {
      var r = window.SetuPlayground.check(ta.value);
      setStatus(r.ok ? 'no errors' : r.diagnostics.length + ' diagnostic(s)');
      out.textContent = r.diagnostics.length ? fmt(r.diagnostics) : 'ok (0 diagnostics)';
    } catch (e) {
      out.textContent = 'playground error: ' + e;
    }
  }

  function doRun() {
    if (!window.SetuPlayground) {
      out.textContent = 'the playground bundle did not load';
      return;
    }
    try {
      var r = window.SetuPlayground.run(ta.value);
      var parts = [];
      if (r.diagnostics.length) parts.push(fmt(r.diagnostics));
      if (r.blocked) {
        parts.push('build blocked: an emission error, so no JavaScript was produced');
        out.textContent = parts.join('\n\n');
        setStatus('blocked');
        return;
      }
      var log = [];
      var shim = {
        log: function () {
          log.push(Array.prototype.slice.call(arguments).join(' '));
        },
        warn: function () {
          log.push(Array.prototype.slice.call(arguments).join(' '));
        },
        error: function () {
          log.push(Array.prototype.slice.call(arguments).join(' '));
        },
      };
      try {
        new Function('console', r.code)(shim);
      } catch (e) {
        log.push('runtime error: ' + e);
      }
      parts.push(log.length ? log.join('\n') : '(no output)');
      out.textContent = parts.join('\n\n');
      setStatus(r.diagnostics.length ? 'ran with diagnostics' : 'ran');
    } catch (e) {
      out.textContent = 'playground error: ' + e;
    }
  }

  if (runBtn) runBtn.addEventListener('click', doRun);
  if (checkBtn) checkBtn.addEventListener('click', doCheck);
  if (resetBtn)
    resetBtn.addEventListener('click', function () {
      ta.value = initial;
      out.textContent = '';
      setStatus('');
    });
  ta.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      doRun();
    }
  });
})();
