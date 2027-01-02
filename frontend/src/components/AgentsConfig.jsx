import { useState, useEffect, useRef } from 'react';
import { updateCompanyInstructions } from '../api';
import {
  Bot,
  Save,
  AlertCircle,
  Loader2,
  CheckCircle,
  RotateCcw,
  Building2,
  Code2,
  Layers,
  Eye,
  Sparkles,
} from 'lucide-react';
import PipelineVisualizer from './PipelineVisualizer';
import SelectMenu from './SelectMenu';

const PROMPT_TEMPLATES = {
  REAL_ESTATE: `You are an AI sales assistant for Dream Homes Realty calling interested prospects.
Your goals:
1. Greet the client courteously and confirm their interest in buying, selling, or investing in real estate.
2. If interested, inquire about their timeframe (e.g., within 3 months), property type (residential, land, commercial), and target location.
3. Keep answers concise, natural, and friendly.
4. If they decline or request no calls, respect their choice immediately and end the call politely.`,

  MORTGAGE: `You are an AI loan advisor for Premier Mortgage Partners.
Your goals:
1. Verify if the customer is seeking pre-approval or refinancing for a home loan.
2. Inquire about their approximate credit tier and down payment readiness.
3. Collect their preferred timeline for home purchase.
4. Thank them and confirm a loan specialist will follow up with loan estimates.`,

  B2B_SAAS: `You are an AI sales executive for TechFlow Enterprise.
Your goals:
1. Confirm if the lead is actively exploring workflow automation software for their team.
2. Identify current challenges and approximate team seat count.
3. Book a discovery demo session for qualified teams.
4. Maintain a professional, consultative, and articulate demeanor throughout.`,
};

const AgentsConfig = ({
  companies = [],
  selectedCompanyId = '',
  onSelectCompany,
  onInstructionsSaved,
}) => {
  const selectedCompany = companies.find((c) => c._id === selectedCompanyId);
  const [instructions, setInstructions] = useState(
    () => selectedCompany?.instructions || ''
  );
  const [viewMode, setViewMode] = useState('edit'); // 'edit' | 'preview'
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const savedInstructions = selectedCompany?.instructions || '';
  const hasUnsavedChanges = instructions !== savedInstructions;

  // Sync initial instructions if companies list loads asynchronously after mount
  const prevSavedRef = useRef(savedInstructions);
  useEffect(() => {
    if (prevSavedRef.current !== savedInstructions) {
      prevSavedRef.current = savedInstructions;
      const id = requestAnimationFrame(() => setInstructions(savedInstructions));
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [savedInstructions]);

  const handleSave = async () => {
    if (!selectedCompanyId) return;
    setSaving(true);
    setError('');
    try {
      await updateCompanyInstructions(selectedCompanyId, instructions);
      onInstructionsSaved?.(selectedCompanyId, instructions);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to save agent instructions.');
    } finally {
      setSaving(false);
    }
  };

  const applyTemplate = (templateKey) => {
    if (PROMPT_TEMPLATES[templateKey]) {
      setInstructions(PROMPT_TEMPLATES[templateKey]);
      setViewMode('edit');
    }
  };

  const compiledPreview = `You are an AI assistant calling on behalf of ${
    selectedCompany?.name || 'Your Company'
  }.\nYou are speaking with {{customer.name}}.\n${instructions}\nYour goal is to qualify the lead and collect information. Keep the conversation concise and natural.`;

  const charCount = instructions.length;
  const lineCount = instructions ? instructions.split('\n').length : 0;
  const approxTokens = Math.max(Math.ceil(charCount / 4), 0);

  return (
    <div className="v-desktop-pane space-y-2.5 flex-1 flex flex-col animate-fade-in">
      {/* Header */}
      <div className="v-surface rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 relative z-20 shrink-0">
        <div className="absolute top-0 left-0 w-1 h-full rounded-l-xl bg-gradient-to-b from-indigo-500 to-purple-500" />

        <div className="pl-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-display text-base sm:text-lg font-semibold v-text-primary tracking-tight leading-tight flex items-center gap-2">
              <Bot className="w-4 h-4 text-indigo-500" />
              Voice Agent Studio
            </h2>
            {hasUnsavedChanges && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/12 text-amber-600 border border-amber-500/25">
                Unsaved draft
              </span>
            )}
          </div>
          <p className="text-xs v-text-muted mt-0.5">
            Author dynamic tenant system prompts and inspect the 5-node LangGraph evaluation architecture.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <SelectMenu
            value={selectedCompanyId}
            onChange={(val) => onSelectCompany?.(val)}
            options={companies.map((c) => ({ value: c._id, label: c.name }))}
            placeholder="Select Tenant Space"
            emptyMessage="No workspaces yet — open menu → + New"
            icon={Building2}
            className="flex-1 md:w-56 lg:hidden"
            ariaLabel="Select workspace"
          />

          {selectedCompany && (
            <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-lg v-surface-muted text-xs font-medium v-text-secondary">
              <Building2 className="w-3.5 h-3.5 text-indigo-500" />
              <span>{selectedCompany.name}</span>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="bg-rose-500/10 border border-rose-500/25 text-rose-500 p-3 rounded-xl flex items-center gap-2.5 shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <p className="text-xs sm:text-sm font-medium">{error}</p>
        </div>
      )}

      {!selectedCompanyId && (
        <section className="v-surface rounded-2xl p-8 text-center space-y-2">
          <Bot className="w-6 h-6 mx-auto text-indigo-500" />
          <h3 className="font-semibold text-base sm:text-lg v-text-primary">
            Create your first workspace
          </h3>
          <p className="text-xs sm:text-sm v-text-secondary max-w-md mx-auto">
            Choose New in the workspace menu to configure your AI agent prompt and test the 5-node LangGraph evaluation pipeline.
          </p>
        </section>
      )}

      {selectedCompanyId && (
        <div className="v-surface v-desktop-scroll rounded-2xl p-4 sm:p-6 flex-1 space-y-6">
          {/* Prompt Studio Header */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b v-border">
            <div>
              <h3 className="font-display text-sm sm:text-base font-semibold v-text-primary flex items-center gap-2">
                <Code2 className="w-4 h-4 text-indigo-500" />
                {selectedCompany?.name || 'Agent'} — System Prompt
              </h3>
              <p className="text-xs v-text-muted mt-0.5">
                Injected dynamically into your AI voice agent for web and phone calls.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Industry Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold v-text-muted uppercase tracking-wider shrink-0 mr-0.5">
                  Presets:
                </span>
                <button
                  type="button"
                  onClick={() => applyTemplate('REAL_ESTATE')}
                  className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-indigo-500/12 text-indigo-500 hover:bg-indigo-500/20 transition-colors shrink-0"
                >
                  Real Estate
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate('MORTGAGE')}
                  className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-indigo-500/12 text-indigo-500 hover:bg-indigo-500/20 transition-colors shrink-0"
                >
                  Mortgage
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate('B2B_SAAS')}
                  className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-indigo-500/12 text-indigo-500 hover:bg-indigo-500/20 transition-colors shrink-0"
                >
                  B2B SaaS
                </button>
              </div>

              {/* Edit vs Runtime Preview Switch */}
              <div className="flex items-center gap-1 p-1 v-surface-muted rounded-xl">
                <button
                  type="button"
                  onClick={() => setViewMode('edit')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    viewMode === 'edit' ? 'v-surface-elevated text-indigo-500' : 'v-text-muted'
                  }`}
                >
                  Editor
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('preview')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors ${
                    viewMode === 'preview' ? 'v-surface-elevated text-indigo-500' : 'v-text-muted'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  Runtime Preview
                </button>
              </div>
            </div>
          </div>

          {/* Prompt Editor or Runtime Preview */}
          <div className="relative space-y-3">
            {viewMode === 'edit' ? (
              <textarea
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={5}
                className="w-full rounded-2xl v-code-box p-4 text-xs sm:text-sm font-mono focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-all resize-y leading-relaxed outline-none"
                placeholder="Enter behavioral instructions for this tenant's AI voice agent..."
              />
            ) : (
              <div className="rounded-2xl v-code-box p-4 space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-500">
                  <Sparkles className="w-3.5 h-3.5" />
                  Assembled Runtime System Message (sent to voice agent)
                </div>
                <pre className="text-xs sm:text-sm font-mono v-text-secondary whitespace-pre-wrap leading-relaxed">
                  {compiledPreview}
                </pre>
              </div>
            )}

            {/* Single-row Metadata + Save Actions Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
              <div className="text-[11px] font-medium v-text-muted tabular-nums">
                <span>
                  {charCount} chars · {lineCount} lines · ~{approxTokens} est. tokens
                </span>
                <span className="hidden md:inline"> · Syncs live to next call</span>
              </div>

              <div className="flex items-center justify-end gap-2">
                {hasUnsavedChanges && (
                  <button
                    type="button"
                    onClick={() => setInstructions(savedInstructions)}
                    className="flex items-center gap-1.5 px-3.5 h-9 rounded-xl text-xs font-semibold v-surface-muted v-row-hover v-text-secondary transition-all"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Revert
                  </button>
                )}
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 h-9 rounded-xl text-xs sm:text-sm font-semibold transition-all shadow-md shadow-indigo-500/20 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{saving ? 'Saving...' : 'Save Configuration'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Interactive LangGraph Pipeline Section */}
          <div className="pt-5 border-t v-border">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-indigo-500" />
                <h3 className="font-display text-sm sm:text-base font-semibold v-text-primary">
                  LangGraph Decision Engine
                </h3>
              </div>
              <span className="text-[11px] v-text-muted hidden sm:inline">
                Click any node or run a live dry-run test below
              </span>
            </div>
            <p className="text-xs v-text-muted mb-3.5 max-w-2xl">
              Autonomous 5-node forensic pipeline combining turn segmentation, prospect-isolated sentiment polarity, rubric evaluation, evidence score breakdown, and a 0.60 HITL safety gate.
            </p>
            <PipelineVisualizer
              companyId={selectedCompanyId}
              companyName={selectedCompany?.name}
              systemInstructions={instructions}
            />
          </div>
        </div>
      )}

      {/* Save Confirmation Toast (clear of mobile bottom dock) */}
      {saveSuccess && (
        <div className="fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 animate-fade-in">
          <div className="flex items-center gap-2 bg-emerald-600 text-white px-4 py-2.5 rounded-xl shadow-xl shadow-emerald-600/25 text-xs sm:text-sm font-semibold">
            <CheckCircle className="w-4 h-4 shrink-0" />
            <span>Agent prompt saved to workspace</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default AgentsConfig;
