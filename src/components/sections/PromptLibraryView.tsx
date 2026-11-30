import { Library, ShieldCheck } from 'lucide-react';
import type { AppRoute } from '../../utils/router';
import { UpcomingModuleState } from '../common/UpcomingModuleState';

interface PromptLibraryViewProps {
  onNavigate: (route: AppRoute) => void;
}

export function PromptLibraryView({ onNavigate }: PromptLibraryViewProps) {
  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
          <ShieldCheck className="h-3.5 w-3.5 text-slate-400" strokeWidth={1.75} />
          <span>Administrative Module</span>
        </div>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
          Prompt Library
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Internal system prompt templates and structured output schemas reserved for workspace administrators.
        </p>
      </div>

      <UpcomingModuleState
        icon={Library}
        title="Administrative Prompt Management"
        phaseLabel="Administrative Overview — Code-Managed Prompt Registry"
        scopeHeading="Active backend prompt governance"
        description="Server-side Gemini workflows and versioned prompt templates are active in the backend prompt registry. An interactive browser editor for inspecting or editing system prompts is not enabled in this view."
        plannedCapabilities={[
          'Versioned prompt templates are maintained in the server-side prompt registry for each strategy and content stage',
          'Structured JSON output schemas and prompt/context character budgets are enforced on every execution',
          'Prompt execution endpoints require verified workspace-owner authentication',
        ]}
        primaryActionLabel="Back to Dashboard"
        onPrimaryAction={() => onNavigate({ view: 'dashboard' })}
      />
    </div>
  );
}
