import React, { useState } from 'react';
import { Github, Search, Key, Sparkles, Sliders, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';

interface RepoInputProps {
  onAnalyze: (repoUrl: string, githubToken?: string, tone?: string, customInstructions?: string) => Promise<void>;
  isLoading: boolean;
  canBuild: boolean;
  onOpenPricing: () => void;
}

const PRESET_REPOS = [
  { name: 'expressjs/express', tag: 'Backend' },
  { name: 'facebook/react', tag: 'Frontend' },
  { name: 'shadcn-ui/ui', tag: 'UI Library' },
  { name: 'pallets/flask', tag: 'Python' },
];

export const RepoInput: React.FC<RepoInputProps> = ({
  onAnalyze,
  isLoading,
  canBuild,
  onOpenPricing,
}) => {
  const [repoUrl, setRepoUrl] = useState<string>('expressjs/express');
  const [githubToken, setGithubToken] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [tone, setTone] = useState<string>('modern-engineering');
  const [customInstructions, setCustomInstructions] = useState<string>('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrl.trim() || isLoading) return;
    if (!canBuild) {
      onOpenPricing();
      return;
    }
    onAnalyze(repoUrl.trim(), githubToken.trim() || undefined, tone, customInstructions.trim() || undefined);
  };

  const handleSelectPreset = (presetName: string) => {
    setRepoUrl(presetName);
  };

  return (
    <div className="w-full bg-slate-900 border border-slate-800/90 rounded-2xl p-6 sm:p-8 shadow-xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="repo-url-input" className="block text-sm font-semibold text-slate-200 mb-2">
            GitHub Repository URL or Path
          </label>
          <div className="relative flex items-center">
            <div className="absolute left-4 text-slate-400 pointer-events-none">
              <Github className="w-5 h-5" />
            </div>
            <input
              id="repo-url-input"
              type="text"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="e.g. facebook/react or https://github.com/owner/repo"
              className="w-full pl-12 pr-36 py-3.5 bg-slate-950 border border-slate-700/80 rounded-xl text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-sm font-mono transition-all"
              disabled={isLoading}
              required
            />
            <button
              id="analyze-repo-btn"
              type="submit"
              disabled={isLoading || !repoUrl.trim()}
              className="absolute right-2 top-2 bottom-2 px-5 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-lg text-xs flex items-center space-x-2 transition-all shadow-md shadow-indigo-600/30 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{canBuild ? 'Generate README' : 'Upgrade to Build'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-500 font-medium">Try popular repos:</span>
          {PRESET_REPOS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() => handleSelectPreset(preset.name)}
              className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/60 transition-colors"
            >
              <span className="font-mono">{preset.name}</span>
              <span className="text-[10px] px-1 py-0.2 rounded bg-slate-900 text-slate-400">{preset.tag}</span>
            </button>
          ))}
        </div>

        {/* Advanced Options Toggle */}
        <div className="pt-2 border-t border-slate-800/60">
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="inline-flex items-center space-x-1.5 text-xs text-slate-400 hover:text-slate-200 transition-colors"
          >
            <Sliders className="w-3.5 h-3.5 text-indigo-400" />
            <span>Advanced Customization & GitHub Token</span>
            {showAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          {showAdvanced && (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-slate-950/60 border border-slate-800 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1.5 flex items-center space-x-1">
                  <Key className="w-3.5 h-3.5 text-amber-400" />
                  <span>GitHub Personal Token (Optional)</span>
                </label>
                <input
                  type="password"
                  value={githubToken}
                  onChange={(e) => setGithubToken(e.target.value)}
                  placeholder="ghp_... (for private repos & 5000 req/hr)"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-xs font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-500">Only used server-side during generation; never stored.</p>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1.5">
                  Documentation Tone & Archetype
                </label>
                <select
                  value={tone}
                  onChange={(e) => setTone(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-xs"
                >
                  <option value="modern-engineering">Modern Engineering (Crisp, Badges, Pragmatic)</option>
                  <option value="enterprise-comprehensive">Enterprise & Comprehensive (Full Architecture & API)</option>
                  <option value="minimalist-fast">Minimalist & Fast (Quickstart focus)</option>
                  <option value="tutorial-educational">Tutorial & Educational (Beginner-friendly walkthrough)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-slate-300 font-medium mb-1.5">
                  Custom Instructions / Special Emphasis (Optional)
                </label>
                <input
                  type="text"
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  placeholder="e.g. 'Highlight Docker Compose setup and emphasize JWT security middleware'"
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 text-xs"
                />
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  );
};
