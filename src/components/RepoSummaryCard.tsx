import React from 'react';
import { Star, GitFork, AlertCircle, Scale, Layers, FolderGit2, ExternalLink, Code2 } from 'lucide-react';
import { RepoAnalysis } from '../types';

interface RepoSummaryCardProps {
  analysis: RepoAnalysis;
}

export const RepoSummaryCard: React.FC<RepoSummaryCardProps> = ({ analysis }) => {
  return (
    <div className="w-full bg-slate-900 border border-slate-800 rounded-xl p-5 mb-6 shadow-md">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center space-x-2">
            <h3 className="text-lg font-bold text-white font-mono">{analysis.fullName}</h3>
            <a
              href={analysis.url}
              target="_blank"
              rel="noreferrer"
              className="text-slate-400 hover:text-indigo-400 transition-colors p-1"
              title="Open on GitHub"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">{analysis.description}</p>
        </div>

        {/* GitHub Stats Badges */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 text-xs text-amber-300">
            <Star className="w-3.5 h-3.5 fill-amber-300" />
            <span>{analysis.stars.toLocaleString()}</span>
          </div>
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 text-xs text-indigo-300">
            <GitFork className="w-3.5 h-3.5" />
            <span>{analysis.forks.toLocaleString()}</span>
          </div>
          <div className="flex items-center space-x-1.5 px-2.5 py-1 rounded-md bg-slate-950 border border-slate-800 text-xs text-slate-300">
            <Scale className="w-3.5 h-3.5 text-emerald-400" />
            <span>{analysis.license}</span>
          </div>
        </div>
      </div>

      {/* Tech Stack & Detected Architecture */}
      <div className="pt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div>
          <div className="flex items-center space-x-1.5 text-slate-400 font-semibold mb-2">
            <Layers className="w-3.5 h-3.5 text-indigo-400" />
            <span>Detected Tech Stack</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {analysis.detectedStack.map((tech) => (
              <span
                key={tech}
                className="px-2 py-0.5 rounded-md bg-indigo-950/50 border border-indigo-500/20 text-indigo-300 font-medium text-[11px]"
              >
                {tech}
              </span>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center space-x-1.5 text-slate-400 font-semibold mb-2">
            <FolderGit2 className="w-3.5 h-3.5 text-violet-400" />
            <span>Repository Structure ({analysis.fileTree.length} root items)</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {analysis.fileTree.slice(0, 10).map((file) => (
              <span
                key={file}
                className="px-1.5 py-0.5 rounded bg-slate-950 text-slate-400 font-mono text-[10px] border border-slate-800"
              >
                {file}
              </span>
            ))}
            {analysis.fileTree.length > 10 && (
              <span className="text-[10px] text-slate-500 self-center">
                +{analysis.fileTree.length - 10} more
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
