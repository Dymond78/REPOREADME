import { authFetch } from '../lib/auth';
import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Copy,
  Download,
  Check,
  Eye,
  FileCode,
  Wand2,
  RefreshCw,
  Sparkles,
  Layers,
  ChevronRight,
  Terminal,
  ExternalLink,
  Loader2,
  AlertCircle
} from 'lucide-react';
import { ReadmeGenerationResult, UserSubscription, PlanTier, GeneratedReadmeSection, RepoAnalysis } from '../types';

interface ReadmeEditorProps {
  generation: ReadmeGenerationResult;
  analysis: RepoAnalysis;
  subscription: UserSubscription;
  tier: PlanTier;
  onOpenPricing: () => void;
  onUpdateGeneration: (newResult: ReadmeGenerationResult) => void;
  onUpdateSubscription: (sub: UserSubscription) => void;
}

export const ReadmeEditor: React.FC<ReadmeEditorProps> = ({
  generation,
  analysis,
  subscription,
  tier,
  onOpenPricing,
  onUpdateGeneration,
  onUpdateSubscription,
}) => {
  const [activeTab, setActiveTab] = useState<'preview' | 'raw' | 'rewriter' | 'automate'>('preview');
  const [markdown, setMarkdown] = useState<string>(generation.markdown);
  const [copied, setCopied] = useState<boolean>(false);
  const [rewritingSectionId, setRewritingSectionId] = useState<string | null>(null);
  const [rewritePrompt, setRewritePrompt] = useState<string>('');
  const [rewriteError, setRewriteError] = useState<string | null>(null);

  // Sync markdown if generation updates
  React.useEffect(() => {
    setMarkdown(generation.markdown);
  }, [generation.markdown]);

  const handleCopy = () => {
    navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'README.md';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleRewriteSection = async (section: GeneratedReadmeSection) => {
    // Check rewrite allowance
    if (subscription.rewritesUsed >= subscription.rewritesAllowance) {
      onOpenPricing();
      return;
    }

    setRewritingSectionId(section.id);
    setRewriteError(null);

    try {
      const res = await authFetch('/api/generate/rewrite-section', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sectionTitle: section.title,
          sectionContent: section.content,
          repoContext: {
            name: analysis.fullName,
            description: analysis.description,
            stack: analysis.detectedStack,
          },
          instructions: rewritePrompt || 'Enhance with higher technical depth, runnable code, and refined clarity.',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to rewrite section');
      }

      // Update markdown replacing the old section content
      const updatedMarkdown = markdown.replace(section.content, data.rewrittenContent);
      setMarkdown(updatedMarkdown);

      // Update sections list in result
      const updatedSections = generation.sections.map((s) =>
        s.id === section.id ? { ...s, content: data.rewrittenContent } : s
      );

      onUpdateGeneration({
        ...generation,
        markdown: updatedMarkdown,
        sections: updatedSections,
      });

      if (data.subscription) {
        onUpdateSubscription(data.subscription);
      }
    } catch (err: any) {
      console.error('Section rewrite error:', err);
      setRewriteError(err.message || 'Error occurred while rewriting');
    } finally {
      setRewritingSectionId(null);
    }
  };

  const rewritesRemaining = Math.max(0, subscription.rewritesAllowance - subscription.rewritesUsed);

  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
      {/* Top action toolbar */}
      <div className="px-4 py-3 sm:px-6 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        {/* View Tabs */}
        <div className="flex items-center space-x-1 bg-slate-900 p-1 rounded-xl border border-slate-800 text-xs">
          <button
            id="tab-preview-btn"
            onClick={() => setActiveTab('preview')}
            className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg font-medium transition-all ${
              activeTab === 'preview'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>GitHub Preview</span>
          </button>
          <button
            id="tab-raw-btn"
            onClick={() => setActiveTab('raw')}
            className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg font-medium transition-all ${
              activeTab === 'raw'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileCode className="w-3.5 h-3.5" />
            <span>Raw Markdown</span>
          </button>
          <button
            id="tab-rewriter-btn"
            onClick={() => setActiveTab('rewriter')}
            className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg font-medium transition-all ${
              activeTab === 'rewriter'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5 text-amber-300" />
            <span>Section Rewriter ({rewritesRemaining} left)</span>
          </button>
          <button
            id="tab-automate-btn"
            onClick={() => setActiveTab('automate')}
            className={`inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg font-medium transition-all ${
              activeTab === 'automate'
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5 text-cyan-400" />
            <span>CI & Auto-Push</span>
          </button>
        </div>

        {/* Quick Actions */}
        <div className="flex items-center space-x-2">
          <span className="text-xs text-slate-500 hidden md:inline">
            {generation.stats.words} words • {generation.stats.codeBlocks} code blocks
          </span>
          <button
            id="copy-readme-btn"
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
                <span>Copy Markdown</span>
              </>
            )}
          </button>
          <button
            id="download-readme-btn"
            onClick={handleDownload}
            className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow shadow-indigo-600/30 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download README.md</span>
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div className="p-6 sm:p-8 min-h-[550px]">
        {/* Tab 1: Live Preview */}
        {activeTab === 'preview' && (
          <div className="max-w-4xl mx-auto bg-slate-950 border border-slate-800/80 rounded-xl p-6 sm:p-10 shadow-inner">
            <div className="markdown-body">
              <ReactMarkdown>{markdown}</ReactMarkdown>
            </div>
          </div>
        )}

        {/* Tab 2: Raw Markdown Editor */}
        {activeTab === 'raw' && (
          <div className="w-full">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-slate-400 font-mono">README.md (Directly Editable)</span>
              <span className="text-xs text-slate-500">Edit below and copy or download anytime</span>
            </div>
            <textarea
              id="raw-markdown-textarea"
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              rows={24}
              className="w-full p-4 bg-slate-950 border border-slate-800 rounded-xl font-mono text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 leading-relaxed resize-y"
              spellCheck={false}
            />
          </div>
        )}

        {/* Tab 3: Section Rewriter */}
        {activeTab === 'rewriter' && (
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center space-x-2">
                    <Sparkles className="w-4 h-4 text-amber-300" />
                    <span>Modular Section Rewriter</span>
                  </h4>
                  <p className="text-xs text-slate-400 mt-1">
                    Select any section to refine, rewrite, or expand with specialized prompts.
                  </p>
                </div>
                <div className="text-xs px-3 py-1.5 rounded-lg bg-indigo-950/60 border border-indigo-500/30 text-indigo-300">
                  Rewrites remaining: <strong className="text-white">{rewritesRemaining}</strong>
                </div>
              </div>

              {rewriteError && (
                <div className="mt-3 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center space-x-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{rewriteError}</span>
                </div>
              )}

              <div className="mt-4">
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Rewrite Prompt / Modification Goal:
                </label>
                <input
                  type="text"
                  value={rewritePrompt}
                  onChange={(e) => setRewritePrompt(e.target.value)}
                  placeholder="e.g. 'Add a comprehensive CLI flags table' or 'Include a production Docker run command'"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>

            {/* List of Detected Sections */}
            <div className="space-y-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Document Sections ({generation.sections.length})
              </span>
              {generation.sections.map((sec) => (
                <div
                  key={sec.id}
                  className="p-4 bg-slate-950/80 border border-slate-800 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-slate-700 transition-colors"
                >
                  <div className="max-w-xl">
                    <h5 className="font-semibold text-sm text-white">{sec.title}</h5>
                    <p className="text-xs text-slate-400 mt-1 line-clamp-2 font-mono">
                      {sec.content.replace(/^#+\s+/gm, '').substring(0, 140)}...
                    </p>
                  </div>

                  <button
                    onClick={() => handleRewriteSection(sec)}
                    disabled={rewritingSectionId === sec.id}
                    className="inline-flex items-center space-x-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-indigo-300 hover:text-white border border-slate-700 transition-colors flex-shrink-0 disabled:opacity-50"
                  >
                    {rewritingSectionId === sec.id ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                        <span>Refining Section...</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-3.5 h-3.5 text-amber-300" />
                        <span>Rewrite Section</span>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 4: CI & Auto-Push Automation (Spec: "Paid tiers add re-generation on push") */}
        {activeTab === 'automate' && (
          <div className="max-w-4xl mx-auto space-y-6">
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-6">
              <div className="flex items-center space-x-3 mb-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center">
                  <Terminal className="w-4 h-4 text-indigo-400" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-white">GitHub Actions: Auto-Regenerate on Push</h4>
                  <p className="text-xs text-slate-400">Spec Feature: Keep your README and API reference in sync automatically on every commit.</p>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed mb-4">
                Add this workflow file to your repo at <code className="text-indigo-300">.github/workflows/repo-readme-sync.yml</code>. Whenever new features or endpoints are pushed to <code className="text-indigo-300">main</code>, Readme App automatically updates the README and submits a clean pull request.
              </p>

              <div className="relative">
                <pre className="p-4 bg-slate-900 border border-slate-800 rounded-xl text-xs font-mono text-slate-300 overflow-x-auto leading-relaxed">
{`name: Auto-Sync README & API Docs
on:
  push:
    branches: [ main ]
    paths-ignore:
      - 'README.md'
      - 'docs/**'

jobs:
  update-readme:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4

      - name: Generate Updated Documentation
        run: |
          curl -X POST "${window.location.origin}/api/generate/readme" \\
            -H "Content-Type: application/json" \\
            -d '{"analysis": {"fullName": "${analysis.fullName}", "url": "${analysis.url}", "primaryLanguage": "${analysis.primaryLanguage}"}}' \\
            -o new_readme.json

      - name: Create Documentation Pull Request
        uses: peter-evans/create-pull-request@v5
        with:
          commit-message: "docs(readme): automated update from Readme App"
          title: "docs: update README & API documentation"
          branch: "docs/readme-sync"
`}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
