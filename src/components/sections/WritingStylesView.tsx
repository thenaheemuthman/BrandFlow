import { Feather } from 'lucide-react';
import type { AppRoute } from '../../utils/router';
import { UpcomingModuleState } from '../common/UpcomingModuleState';

interface WritingStylesViewProps {
  onNavigate: (route: AppRoute) => void;
}

export function WritingStylesView({ onNavigate }: WritingStylesViewProps) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Writing Styles
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Reusable editorial voice profiles, formatting preferences, and tone standards.
        </p>
      </div>

      <UpcomingModuleState
        icon={Feather}
        title="Writing Style Library"
        phaseLabel="Standalone Library — Not Yet Enabled"
        scopeHeading="Where voice & tone rules live today"
        description="A standalone cross-brand preset library is not enabled in this workspace. Brand-specific tone of voice, editorial guidelines, and content formatting rules are configured inside each brand's Content Strategy and applied in Content Studio."
        plannedCapabilities={[
          'Brand tone of voice, attributes, and editorial guardrails are managed per brand in Content Strategy',
          'Draft generation and refinement in Content Studio accept per-asset tone and format preferences',
          'Cross-brand reusable style presets are not currently stored in this library view',
        ]}
        primaryActionLabel="Back to Dashboard"
        onPrimaryAction={() => onNavigate({ view: 'dashboard' })}
      />
    </div>
  );
}
