import { useState } from 'react';
import {
  Play,
  Brain,
  ShieldAlert,
  Database,
  Activity,
  Sparkles,
  Filter,
  FlaskConical,
  Loader2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { simulateEvaluation } from '../api';

const NODES = [
  {
    id: 'ingest',
    step: '01',
    title: 'Transcript Analysis',
    shortDesc: 'Separates customer vs AI speech and detects unanswered calls.',
    tag: 'Step 1',
    icon: Filter,
    iconBg: 'bg-sky-600',
    accentBorder: 'border-sky-500/40 ring-2 ring-sky-500/20',
    specTitle: 'Transcript Preparation',
    specSummary:
      'Loads your workspace instructions and isolates customer speech from AI prompts so scripted politeness never inflates scores.',
    stack: 'Speaker Separation + Voicemail Detection',
  },
  {
    id: 'sentiment',
    step: '02',
    title: 'Sentiment Check',
    shortDesc: 'Measures customer tone and call trajectory from -1 to +1.',
    tag: 'Step 2',
    icon: Activity,
    iconBg: 'bg-blue-600',
    accentBorder: 'border-blue-500/40 ring-2 ring-blue-500/20',
    specTitle: 'Customer Sentiment',
    specSummary:
      'Scores emotional tone and tracks how sentiment shifts between the start and end of the call.',
    stack: 'Tone Polarity + Trajectory Tracking',
  },
  {
    id: 'evaluate',
    step: '03',
    title: 'Criteria Scoring',
    shortDesc: 'Evaluates calls against your prompt and breaks down evidence.',
    tag: 'Step 3',
    icon: Brain,
    iconBg: 'bg-indigo-600',
    accentBorder: 'border-indigo-500/40 ring-2 ring-indigo-500/20',
    specTitle: 'Lead Evaluation',
    specSummary:
      'Matches customer responses against your workspace criteria, extracts buying signals, and scores Intent, Depth, Match, and Tone.',
    stack: 'AI Evaluation + Evidence Breakdown',
  },
  {
    id: 'confidence',
    step: '04',
    title: 'Review Gate',
    shortDesc: 'Flags low-confidence or conflicting calls for manual review.',
    tag: 'Safety',
    icon: ShieldAlert,
    iconBg: 'bg-amber-500',
    accentBorder: 'border-amber-500/40 ring-2 ring-amber-500/20',
    specTitle: 'Manual Review Check',
    specSummary:
      'Routes low-evidence (< 60%), unanswered, or contradictory calls to Needs Review so you stay in control.',
    stack: 'Auto-Review Threshold (0.60)',
  },
  {
    id: 'persist',
    step: '05',
    title: 'Save & Sync',
    shortDesc: 'Updates lead status, scores, and notifies your workspace.',
    tag: 'Live',
    icon: Database,
    iconBg: 'bg-emerald-600',
    accentBorder: 'border-emerald-500/40 ring-2 ring-emerald-500/20',
    specTitle: 'Save Results',
    specSummary:
      'Saves the outcome, score breakdown, sentiment, and summary to your lead record and updates the dashboard live.',
    stack: 'Real-Time Workspace Sync',
  },
];

const SAMPLE_SCENARIOS = [
  {
    label: '5-Acre Land Buyer',
    transcript: `AI: Hello! Calling from Dream Homes Realty. Are you looking to buy or sell property within the next 3 months?
User: I'm thinking to buy 5 acres of land.
AI: That sounds exciting. You have a specific location in mind?
User: Yes, near the highway corridor. Please share pricing and options.`,
  },
  {
    label: 'Firm Refusal vs AI Hype',
    transcript: `AI: Hi there! Thank you so much for taking my call! Would you like to buy a villa or plot today?
User: No, I am not interested in buying right now. Already bought a home, please stop calling.`,
  },
  {
    label: 'Voicemail / Short',
    transcript: `AI: Hello, calling from Dream Homes Realty...
User: You have reached the voicemail box. Please leave a message after the tone.`,
  },
];

const PipelineVisualizer = ({ companyId = '', companyName = '', systemInstructions = '' }) => {
  const [selectedNodeId, setSelectedNodeId] = useState('evaluate');
  const [showSandbox, setShowSandbox] = useState(false);
  const [sampleTranscript, setSampleTranscript] = useState(SAMPLE_SCENARIOS[0].transcript);
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState('');
  const [simResult, setSimResult] = useState(null);

  const activeNode = NODES.find((n) => n.id === selectedNodeId) || NODES[0];

  const handleSimulate = async () => {
    if (!sampleTranscript.trim()) return;
    setSimulating(true);
    setSimError('');
    try {
      const data = await simulateEvaluation({
        company_id: companyId,
        company_name: companyName,
        system_instructions: systemInstructions,
        transcript: sampleTranscript,
      });
      setSimResult(data);
    } catch (err) {
      setSimError(err.response?.data?.detail || 'Simulation failed to run.');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="w-full v-surface-muted rounded-2xl p-4 sm:p-5 space-y-4">
      {/* Top Flow Grid (fits cleanly across desktop without clipping) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
        {NODES.map((node) => {
          const Icon = node.icon;
          const isSelected = node.id === selectedNodeId;
          return (
            <button
              key={node.id}
              type="button"
              onClick={() => setSelectedNodeId(node.id)}
              className={`text-left p-3 rounded-2xl v-surface-elevated transition-all cursor-pointer relative flex flex-col justify-between ${
                isSelected
                  ? node.accentBorder
                  : 'hover:border-blue-400/40 opacity-90 hover:opacity-100'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div
                    className={`w-7 h-7 rounded-lg ${node.iconBg} flex items-center justify-center text-white shadow-xs shrink-0`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-[9px] font-semibold px-2 py-0.5 rounded-full v-surface-muted v-text-muted uppercase tracking-wider whitespace-nowrap shrink-0">
                    {node.tag}
                  </span>
                </div>
                <h4 className="font-semibold v-text-primary text-xs tracking-tight flex items-center gap-1">
                  <span>{node.step}.</span>
                  <span>{node.title}</span>
                </h4>
                <p className="text-[11px] v-text-muted mt-1 leading-snug">
                  {node.shortDesc}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Node Interactive Inspector */}
      <div className="v-surface-elevated rounded-xl p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span className="text-xs font-semibold font-mono v-text-primary truncate">
              {activeNode.specTitle}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowSandbox((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-xl text-xs font-semibold bg-indigo-500/12 text-indigo-600 border border-indigo-500/25 hover:bg-indigo-500/20 transition-colors shrink-0"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            {showSandbox ? 'Hide Simulator' : 'Try Simulator'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs v-text-secondary leading-relaxed">{activeNode.specSummary}</p>
          <div className="sm:max-w-xs shrink-0 px-3 py-1.5 rounded-xl v-code-box text-[11px] font-mono v-text-secondary">
            {activeNode.stack}
          </div>
        </div>
      </div>

      {/* Interactive Dry-Run Pipeline Sandbox */}
      {showSandbox && (
        <div className="v-surface-elevated rounded-2xl p-4 space-y-3 border border-indigo-500/25 animate-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs sm:text-sm font-semibold v-text-primary flex items-center gap-1.5">
                <FlaskConical className="w-4 h-4 text-indigo-500" />
                Evaluation Simulator
              </h4>
              <p className="text-[11px] v-text-muted">
                Test any sample transcript against your current workspace prompt without changing leads.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_SCENARIOS.map((sc) => (
                <button
                  key={sc.label}
                  type="button"
                  onClick={() => {
                    setSampleTranscript(sc.transcript);
                    setSimResult(null);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium v-surface-muted v-text-secondary v-row-hover transition-colors"
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          <textarea
            rows={4}
            value={sampleTranscript}
            onChange={(e) => { setSampleTranscript(e.target.value); setSimResult(null); }}
            placeholder="Paste sample AI: / User: transcript..."
            className="w-full p-3 text-xs font-mono v-code-box rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/25 resize-y"
          />

          <div className="flex items-center justify-between gap-3 flex-wrap">
            {simError ? (
              <span className="text-xs text-rose-500 font-medium">{simError}</span>
            ) : (
              <span className="text-[11px] v-text-muted">
                Evaluates against {companyName || 'current workspace'} instructions
              </span>
            )}
            <button
              type="button"
              onClick={handleSimulate}
              disabled={simulating || !sampleTranscript.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white transition-all active:scale-95 disabled:opacity-60"
            >
              {simulating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {simulating ? 'Evaluating...' : 'Run Evaluation'}
            </button>
          </div>

          {simResult && (
            <div className="pt-3 border-t v-border space-y-3 animate-fade-in">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="v-surface-muted rounded-xl p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider v-text-muted">
                    Outcome
                  </p>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${
                        simResult.status_outcome === 'QUALIFIED'
                          ? 'bg-emerald-500/12 text-emerald-600 border-emerald-500/25'
                          : simResult.status_outcome === 'NOT_INTERESTED'
                          ? 'bg-rose-500/12 text-rose-600 border-rose-500/25'
                          : 'bg-amber-500/12 text-amber-600 border-amber-500/25'
                      }`}
                    >
                      {simResult.status_outcome === 'QUALIFIED' ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : (
                        <AlertTriangle className="w-3 h-3" />
                      )}
                      {simResult.status_outcome}
                    </span>
                  </div>
                </div>

                <div className="v-surface-muted rounded-xl p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider v-text-muted">
                    Sentiment Polarity
                  </p>
                  <p className="text-xs font-semibold v-text-primary mt-1">
                    {simResult.tone_label || simResult.sentiment}{' '}
                    <span className="font-mono text-[11px] v-text-muted">
                      ({simResult.sentiment_score >= 0 ? '+' : ''}
                      {Number(simResult.sentiment_score ?? 0).toFixed(2)} ·{' '}
                      {simResult.sentiment_trajectory})
                    </span>
                  </p>
                </div>

                <div className="v-surface-muted rounded-xl p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider v-text-muted">
                    Evidence score
                  </p>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-sm font-semibold v-text-primary tabular-nums">
                      {simResult.confidence_score == null ? 'No score' : Math.round(simResult.confidence_score * 100) + '%'}
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full v-surface-elevated v-text-secondary">
                      {simResult.confidence_tier}
                    </span>
                  </div>
                </div>
              </div>

              {simResult.score_breakdown && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    ['intent_clarity', 'Intent Clarity'],
                    ['engagement_depth', 'Dialogue Depth'],
                    ['rubric_alignment', 'Rubric Match'],
                    ['sentiment_alignment', 'Tone Alignment'],
                  ].map(([k, lbl]) => {
                    const v = simResult.score_breakdown[k];
                    if (v === undefined) return null;
                    return (
                      <div key={k} className="v-surface-muted rounded-xl p-2.5">
                        <div className="flex justify-between text-[10px] v-text-muted mb-1">
                          <span>{lbl}</span>
                          <span className="font-semibold v-text-primary tabular-nums">
                            {Math.round(v * 100)}%
                          </span>
                        </div>
                        <div className="h-1.5 bg-slate-500/20 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-indigo-500 rounded-full"
                            style={{ width: `${Math.round(v * 100)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="bg-indigo-500/8 border border-indigo-500/20 rounded-xl p-3 text-xs v-text-primary leading-relaxed">
                <span className="font-semibold text-indigo-500 block text-[10px] uppercase tracking-wider mb-1">
                  Reasoning &amp; Next Step
                </span>
                {simResult.reasoning}
                {simResult.extracted_insights?.evidence_quote && (
                  <blockquote className="my-2 border-l-2 border-teal-500 pl-3 text-xs v-text-secondary break-words">
                    <span className="block font-semibold mb-1">Customer quote</span>
                    “{simResult.extracted_insights.evidence_quote}”
                  </blockquote>
                )}
                {simResult.extracted_insights?.recommended_next_action && (
                  <p className="text-[11px] v-text-secondary mt-1.5 pt-1.5 border-t border-indigo-500/15">
                    Recommended: {simResult.extracted_insights.recommended_next_action}
                  </p>
                )}
              </div>

            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default PipelineVisualizer;
