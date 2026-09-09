import React, { useState } from 'react';
import { X, Puzzle, Download, Copy, Check, ExternalLink, Chrome, ShieldCheck } from 'lucide-react';

interface ExtensionModalProps {
  isOpen: boolean;
  onClose: () => void;
  appUrl: string;
}

export const ExtensionModal: React.FC<ExtensionModalProps> = ({ isOpen, onClose, appUrl }) => {
  const [activeFile, setActiveFile] = useState<'manifest' | 'content' | 'popup'>('manifest');
  const [copied, setCopied] = useState<boolean>(false);

  if (!isOpen) return null;

  const manifestCode = `{
  "manifest_version": 3,
  "name": "RepoReadme — GitHub 1-Click AI README",
  "version": "1.0.0",
  "description": "Generate Shields.io badges, installation, and API docs with 1 click on any GitHub repo.",
  "permissions": ["activeTab", "scripting"],
  "host_permissions": ["https://github.com/*"],
  "action": {
    "default_popup": "popup.html",
    "default_icon": "icon.png"
  },
  "content_scripts": [
    {
      "matches": ["https://github.com/*/*"],
      "js": ["content.js"]
    }
  ]
}`;

  const contentJsCode = `// RepoReadme Content Script: Injects a 1-click "Generate README" button directly on GitHub
(function() {
  function injectButton() {
    if (document.getElementById('repo-readme-injected-btn')) return;
    const fileNav = document.querySelector('.file-navigation') || document.querySelector('#repo-content-pjax-container');
    if (!fileNav) return;

    const btn = document.createElement('a');
    btn.id = 'repo-readme-injected-btn';
    btn.href = '${appUrl}?repo=' + encodeURIComponent(window.location.pathname.replace(/^\\//, ''));
    btn.target = '_blank';
    btn.className = 'btn btn-sm btn-primary ml-2';
    btn.style.cssText = 'background: #6366f1; color: white; border: none; font-weight: 600; border-radius: 6px; padding: 3px 12px; margin-left: 8px;';
    btn.innerHTML = '⚡ Generate README';
    fileNav.appendChild(btn);
  }

  setInterval(injectButton, 2000);
})();`;

  const popupHtmlCode = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { width: 320px; font-family: -apple-system, sans-serif; background: #0f172a; color: white; padding: 16px; margin: 0; }
    h3 { margin: 0 0 8px 0; font-size: 16px; font-weight: 700; color: #818cf8; }
    p { font-size: 12px; color: #94a3b8; line-height: 1.5; margin: 0 0 16px 0; }
    a.btn { display: block; text-align: center; background: #6366f1; color: white; padding: 10px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 13px; }
  </style>
</head>
<body>
  <h3>RepoReadme</h3>
  <p>Generate production-grade READMEs & API docs for the active GitHub repository in seconds.</p>
  <a class="btn" href="${appUrl}" target="_blank">Open RepoReadme Studio</a>
</body>
</html>`;

  const currentCode = activeFile === 'manifest' ? manifestCode : activeFile === 'content' ? contentJsCode : popupHtmlCode;

  const handleCopy = () => {
    navigator.clipboard.writeText(currentCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadAll = () => {
    // Download zip or individual manifest
    const blob = new Blob([manifestCode], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'manifest.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-3xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-8">
        <div className="p-6 sm:p-8 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center">
              <Chrome className="w-5 h-5 text-violet-400" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Chrome Extension & GitHub App Bundle</h3>
              <p className="text-xs text-slate-400">Distribute on Chrome Web Store ($5 one-time) or load locally in 30 seconds</p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 sm:p-8 space-y-5">
          {/* Quick Install Guide */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300">
            <h4 className="font-semibold text-white flex items-center space-x-1.5 mb-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>How to test the extension in Chrome:</span>
            </h4>
            <ol className="list-decimal pl-5 space-y-1 text-slate-400">
              <li>Create a local directory named <code className="text-indigo-300">reporeadme-extension</code>.</li>
              <li>Save the 3 files below: <code className="text-indigo-300">manifest.json</code>, <code className="text-indigo-300">content.js</code>, and <code className="text-indigo-300">popup.html</code>.</li>
              <li>Open <code className="text-indigo-300">chrome://extensions/</code> in Chrome and enable <strong>Developer mode</strong>.</li>
              <li>Click <strong>Load unpacked</strong> and select the directory.</li>
            </ol>
          </div>

          {/* File Picker */}
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-xs">
              <button
                onClick={() => setActiveFile('manifest')}
                className={`px-3 py-1.5 rounded-md font-mono transition-colors ${
                  activeFile === 'manifest' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                manifest.json
              </button>
              <button
                onClick={() => setActiveFile('content')}
                className={`px-3 py-1.5 rounded-md font-mono transition-colors ${
                  activeFile === 'content' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                content.js
              </button>
              <button
                onClick={() => setActiveFile('popup')}
                className={`px-3 py-1.5 rounded-md font-mono transition-colors ${
                  activeFile === 'popup' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                popup.html
              </button>
            </div>

            <button
              onClick={handleCopy}
              className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy File Code</span>
                </>
              )}
            </button>
          </div>

          {/* Code Viewer */}
          <pre className="p-4 bg-slate-950 border border-slate-800 rounded-xl font-mono text-xs text-indigo-300 overflow-x-auto max-h-60">
            {currentCode}
          </pre>
        </div>
      </div>
    </div>
  );
};
