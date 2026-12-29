import React, { useState, useEffect } from 'react';
import CopyButton from '../Header/CopyButton';

export const CAPTCHA_CAPTURE_SCRIPT = `async function getCaptchaToken() {
  const session = await window.cookieStore.get('__session');
  if (!session?.value) throw new Error('Could not find __session cookie');

  const checkRes = await fetch('https://suno.com/a/api/c/check', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: \`Bearer \${session.value}\`,
    },
    body: JSON.stringify({ ctype: 'generation' }),
    credentials: 'include',
  });

  if (!checkRes.ok) {
    throw new Error(\`Check request failed with status \${checkRes.status}\`);
  }

  const { required } = await checkRes.json();
  if (required === false) {
    return { required: false, captchaToken: null };
  }

  const originalFetch = window.fetch;

  return new Promise((resolve, reject) => {
    const fail = (err) => {
      window.fetch = originalFetch;
      reject(err);
    };

    const done = (result) => {
      window.fetch = originalFetch;
      resolve(result);
    };

    window.fetch = async (...args) => {
      const [resource, config] = args;
      const url = typeof resource === 'string' ? resource : resource?.url || '';

      if (url.includes('/api/generate/v2-web/')) {
        console.log('hCaptcha token intercepted! Halting request...');
        try {
          const bodyText =
            config?.body ??
            (resource instanceof Request ? await resource.clone().text() : '{}');
          const { token: captchaToken } = JSON.parse(bodyText || '{}');

          done({ required: true, captchaToken });
        } catch (err) {
          fail(err);
        }
        return new Promise(() => {});
      }
      return originalFetch.apply(window, args);
    };

    try {
      const createBtn = document.querySelector('[data-create-field="create-button"]');
      if (!createBtn) {
        return fail(new Error('Could not find [data-create-field="create-button"]'));
      }

      createBtn.click();
      console.log('Create button clicked. Please solve the hCaptcha in the browser...');
    } catch (err) {
      fail(err);
    }
  });
}

((c = copy) =>
  getCaptchaToken()
    .then(({ required, captchaToken } = {}) => {
      if (required === false) {
        return console.log('Token not required; check returned False.');
      }
      if (!captchaToken) throw new Error('Capture returned null.');

      c(captchaToken);
      console.log('Captcha copied');
    })
    .catch((e) => console.error('Error capturing token:', e)))();`;

interface CaptchaTokenPanelProps {
  captchaToken: string;
  onCaptchaTokenChange: (token: string) => void;
  captchaRequired: boolean;
}

const CaptchaTokenPanel: React.FC<CaptchaTokenPanelProps> = ({
  captchaToken,
  onCaptchaTokenChange,
  captchaRequired,
}) => {
  const [showScript, setShowScript] = useState(false);

  useEffect(() => {
    if (captchaRequired && !captchaToken.trim()) {
      setShowScript(true);
    }
  }, [captchaRequired, captchaToken]);

  const hasToken = captchaToken.trim().length > 0;

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        onCaptchaTokenChange(text.trim());
      }
    } catch (err) {
      console.warn('Clipboard read failed:', err);
    }
  };

  return (
    <div
      className={`rounded-xl border p-4 transition-all ${
        captchaRequired && !hasToken
          ? 'bg-amber-950/20 border-amber-500/40 shadow-lg shadow-amber-950/20'
          : hasToken
            ? 'bg-emerald-950/20 border-emerald-500/30'
            : 'bg-slate-900/70 border-slate-800'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
            hCaptcha Token
          </span>
          {hasToken ? (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              Ready for next sync
            </span>
          ) : captchaRequired ? (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
              Required by Suno
            </span>
          ) : (
            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
              Optional
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <CopyButton text={CAPTCHA_CAPTURE_SCRIPT} label="Copy Capture Script" />
          <button
            type="button"
            onClick={() => setShowScript((prev) => !prev)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors"
          >
            {showScript ? 'Hide Script' : 'Show Script'}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={captchaToken}
          onChange={(e) => onCaptchaTokenChange(e.target.value)}
          placeholder="Paste captured hCaptcha token here to include in the Suno generation request..."
          className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500/50"
        />
        {hasToken ? (
          <button
            type="button"
            onClick={() => onCaptchaTokenChange('')}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-red-900/40 text-slate-300 hover:text-red-300 border border-slate-700 hover:border-red-500/40 transition-colors whitespace-nowrap"
          >
            Clear
          </button>
        ) : (
          <button
            type="button"
            onClick={handlePasteFromClipboard}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors whitespace-nowrap"
          >
            Paste
          </button>
        )}
      </div>

      {showScript && (
        <div className="mt-3 pt-3 border-t border-slate-800/80 space-y-2">
          <p className="text-xs text-slate-400 leading-relaxed">
            Capture an hCaptcha token on Suno without spending credits on a manual generation:
            <br />
            1. Open{' '}
            <a
              href="https://suno.com/create"
              target="_blank"
              rel="noopener noreferrer"
              className="text-purple-400 underline hover:text-purple-300"
            >
              suno.com/create
            </a>{' '}
            while logged in.
            <br />
            2. Open Developer Tools (<kbd className="bg-slate-800 px-1 py-0.5 rounded text-[11px] text-slate-300">F12</kbd> or{' '}
            <kbd className="bg-slate-800 px-1 py-0.5 rounded text-[11px] text-slate-300">Ctrl+Shift+J</kbd>) &gt; <strong>Console</strong>, paste the script below, and press{' '}
            <kbd className="bg-slate-800 px-1 py-0.5 rounded text-[11px] text-slate-300">Enter</kbd>.
            <br />
            3. Solve the hCaptcha prompt in your browser. The request is halted before generating and the token is copied automatically — paste it above and click <strong>Sync to Suno</strong>.
          </p>
          <div className="bg-black/50 rounded-lg p-3 overflow-x-auto max-h-56 overflow-y-auto custom-scrollbar border border-white/5 shadow-inner">
            <pre className="text-[10px] font-mono text-purple-300/90 whitespace-pre select-all">
              {CAPTCHA_CAPTURE_SCRIPT}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};

export default CaptchaTokenPanel;
