import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './services/api';
import type {
  ActivityEvent,
  Brand,
  BrandFormInput,
  StorageStatus,
  UserProfile,
  WorkspaceSection,
} from './types/brand';
import { parseRoute, routeToPath, type AppRoute } from './utils/router';
import {
  HISTORY_INDEX_STATE_KEY,
  advanceHistoryTrackerOnPush,
  createInitialHistoryTracker,
  readHistoryIndex,
  resolvePopStateDiscard,
  resolvePopStateStay,
  resolvePopStateTransition,
  type HistoryTrackerState,
} from './utils/unsavedChanges';
import { AppShell } from './components/layout/AppShell';
import { DashboardView } from './components/dashboard/DashboardView';
import { MyBrandsView } from './components/brands/MyBrandsView';
import { BrandFormView } from './components/brands/BrandFormView';
import { BrandWorkspaceView } from './components/workspace/BrandWorkspaceView';
import { ContentStudioGlobalView } from './components/sections/ContentStudioGlobalView';
import { WritingStylesView } from './components/sections/WritingStylesView';
import { PromptLibraryView } from './components/sections/PromptLibraryView';
import { SettingsView } from './components/sections/SettingsView';
import { ConfirmDialog } from './components/common/ConfirmDialog';
import { ToastBanner, type ToastMessage } from './components/common/ToastBanner';
import { useAuth } from './auth/AuthProvider';
import { LoginView } from './components/auth/LoginView';
import { VoiceRecordingProvider } from './components/voice';

const INITIAL_PROFILE: UserProfile = {
  id: 'user-default',
  fullName: 'Naheem Uthman',
  email: '',
  role: 'Brand Strategist',
  organization: 'BrandFlow Workspace',
};

const INITIAL_STORAGE: StorageStatus = {
  mode: 'local-file',
  persisted: true,
  supabaseConfigured: false,
  geminiConfigured: false,
  requiredEnvVars: [],
};

const SECTION_LABELS: Record<WorkspaceSection, string> = {
  overview: 'Overview',
  'brand-foundation': 'Brand Foundation',
  'brand-messaging': 'Brand Messaging',
  'customer-intelligence': 'Customer Intelligence',
  'marketing-strategy': 'Marketing Strategy',
  'content-strategy': 'Content Strategy',
  'content-calendar': 'Content Calendar',
  'content-studio': 'Content Studio',
  'brand-settings': 'Brand Settings',
};

export function App() {
  const auth = useAuth();
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRoute(window.location.pathname),
  );
  const [brands, setBrands] = useState<Brand[]>([]);
  const [activities, setActivities] = useState<ActivityEvent[]>([]);
  const [profile, setProfile] = useState<UserProfile>(INITIAL_PROFILE);
  const [storage, setStorage] = useState<StorageStatus>(INITIAL_STORAGE);
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [brandToDelete, setBrandToDelete] = useState<Brand | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const dirtySourcesRef = useRef<Map<string, boolean>>(new Map());
  const [isAnyDirty, setIsAnyDirty] = useState<boolean>(false);

  interface PendingDiscardConfirmation {
    title: string;
    description: string;
    confirmLabel?: string;
    cancelLabel?: string;
    onConfirm: () => void;
    onCancel?: () => void;
  }

  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingDiscardConfirmation | null>(null);
  const pendingConfirmationRef = useRef<PendingDiscardConfirmation | null>(null);

  const routeRef = useRef<AppRoute>(route);
  routeRef.current = route;

  const historyTrackerRef = useRef<HistoryTrackerState>(
    createInitialHistoryTracker(readHistoryIndex(window.history.state) ?? 0),
  );
  const pendingPopProceedRef = useRef<(() => void) | null>(null);

  const setDirtySource = useCallback((sourceKey: string, dirty: boolean) => {
    const map = dirtySourcesRef.current;
    const prev = map.get(sourceKey) === true;
    if (prev === dirty) return;
    if (dirty) {
      map.set(sourceKey, true);
    } else {
      map.delete(sourceKey);
    }
    setIsAnyDirty(map.size > 0);
  }, []);

  const clearAllDirtySourcesSync = useCallback(() => {
    dirtySourcesRef.current.clear();
    setIsAnyDirty(false);
  }, []);

  const requestConfirmDiscard = useCallback(
    (
      onDiscard: () => void,
      options?: {
        title?: string;
        description?: string;
        confirmLabel?: string;
        cancelLabel?: string;
      },
    ) => {
      if (pendingConfirmationRef.current) return;
      const confirmation: PendingDiscardConfirmation = {
        title: options?.title ?? 'Discard unsaved changes?',
        description:
          options?.description ??
          'You have unsaved changes. Continuing will discard your unsaved edits.',
        confirmLabel: options?.confirmLabel ?? 'Discard Changes',
        cancelLabel: options?.cancelLabel ?? 'Continue Editing',
        onConfirm: onDiscard,
      };
      pendingConfirmationRef.current = confirmation;
      setPendingConfirmation(confirmation);
    },
    [],
  );

  const handleBrandFormDirtyChange = useCallback(
    (dirty: boolean) => {
      setDirtySource('brand-form', dirty);
    },
    [setDirtySource],
  );

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({
      id: `${Date.now()}`,
      type,
      message,
    });
  }, []);

  const refreshOverview = useCallback(async () => {
    try {
      const data = await api.getWorkspaceOverview();
      setBrands(data.brands);
      setActivities(data.activities);
      setProfile(data.profile);
      setStorage(data.storage);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to load workspace data.';
      showToast('error', message);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (auth.loading || !auth.session) return;
    setLoading(true);
    void refreshOverview();
  }, [auth.loading, auth.session, refreshOverview]);

  useEffect(() => {
    if (readHistoryIndex(window.history.state) === null) {
      const existingState =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as Record<string, unknown>)
          : {};
      window.history.replaceState(
        { ...existingState, [HISTORY_INDEX_STATE_KEY]: historyTrackerRef.current.currentIndex },
        '',
        window.location.pathname + window.location.search,
      );
    }

    const handlePopState = (event: PopStateEvent) => {
      const resolution = resolvePopStateTransition({
        tracker: historyTrackerRef.current,
        targetIndexFromState: readHistoryIndex(event.state),
        isDirty: dirtySourcesRef.current.size > 0,
        currentPathname: window.location.pathname,
      });
      historyTrackerRef.current = resolution.nextTracker;

      if (resolution.kind === 'ignore') {
        const queuedProceed = pendingPopProceedRef.current;
        if (queuedProceed && historyTrackerRef.current.suppressCount === 0) {
          pendingPopProceedRef.current = null;
          queuedProceed();
        }
        return;
      }

      if (resolution.kind === 'revert_duplicate') {
        window.history.go(resolution.restoreDelta);
        return;
      }

      if (resolution.kind === 'commit') {
        clearAllDirtySourcesSync();
        setFormError(null);
        setRoute(parseRoute(resolution.nextPath));
        return;
      }

      window.history.go(resolution.restoreDelta);
      const confirmation: PendingDiscardConfirmation = {
        title: 'Discard unsaved changes?',
        description:
          'You have unsaved changes in this workspace. Navigating away will discard your edits.',
        confirmLabel: 'Discard Changes',
        cancelLabel: 'Continue Editing',
        onConfirm: () => {
          historyTrackerRef.current = resolvePopStateDiscard(historyTrackerRef.current);
          clearAllDirtySourcesSync();
          setFormError(null);
          const proceed = () => {
            window.history.go(resolution.proceedDelta);
          };
          if (historyTrackerRef.current.suppressCount > 0) {
            pendingPopProceedRef.current = proceed;
          } else {
            proceed();
          }
        },
        onCancel: () => {
          pendingPopProceedRef.current = null;
          historyTrackerRef.current = resolvePopStateStay(historyTrackerRef.current);
        },
      };
      pendingConfirmationRef.current = confirmation;
      setPendingConfirmation(confirmation);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [clearAllDirtySourcesSync]);

  useEffect(() => {
    if (!isAnyDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isAnyDirty]);

  const commitNavigation = useCallback(
    (nextRoute: AppRoute) => {
      const nextPath = routeToPath(nextRoute);
      if (window.location.pathname !== nextPath) {
        const { nextTracker, pushedIndex } = advanceHistoryTrackerOnPush(
          historyTrackerRef.current,
        );
        historyTrackerRef.current = nextTracker;
        window.history.pushState({ [HISTORY_INDEX_STATE_KEY]: pushedIndex }, '', nextPath);
      }
      clearAllDirtySourcesSync();
      setFormError(null);
      setRoute(nextRoute);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [clearAllDirtySourcesSync],
  );

  const handleNavigate = useCallback(
    (nextRoute: AppRoute) => {
      if (routeToPath(nextRoute) === routeToPath(routeRef.current)) {
        return;
      }
      if (dirtySourcesRef.current.size > 0) {
        requestConfirmDiscard(
          () => {
            commitNavigation(nextRoute);
          },
          {
            description:
              'You have unsaved changes in this workspace. Leaving now will discard your edits.',
          },
        );
        return;
      }
      commitNavigation(nextRoute);
    },
    [commitNavigation, requestConfirmDiscard],
  );

  // Track brand workspace access when entering a brand workspace
  const activeWorkspaceBrandId =
    route.view === 'brand-workspace' ? route.brandId : null;

  useEffect(() => {
    if (!activeWorkspaceBrandId) return;
    let cancelled = false;
    api
      .getBrand(activeWorkspaceBrandId, true)
      .then((res) => {
        if (cancelled) return;
        setBrands((prev) =>
          prev.map((b) => (b.id === res.brand.id ? res.brand : b)),
        );
        return api.getWorkspaceOverview();
      })
      .then((overview) => {
        if (cancelled || !overview) return;
        setActivities(overview.activities);
      })
      .catch(() => {
        // Brand may not exist; handled gracefully in render
      });
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceBrandId]);

  const activeBrand = useMemo(() => {
    if (route.view === 'brand-workspace' || route.view === 'brand-edit') {
      return brands.find((b) => b.id === route.brandId);
    }
    return undefined;
  }, [brands, route]);

  const brandActivities = useMemo(() => {
    if (!activeBrand) return [];
    return activities.filter((a) => a.brandId === activeBrand.id);
  }, [activities, activeBrand]);

  const handleCreateBrand = async (input: BrandFormInput) => {
    setSubmitting(true);
    setFormError(null);
    try {
      const { brand } = await api.createBrand(input);
      clearAllDirtySourcesSync();
      await refreshOverview();
      showToast('success', `${brand.brandName} created and saved.`);
      commitNavigation({
        view: 'brand-workspace',
        brandId: brand.id,
        section: 'overview',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to create brand.';
      setFormError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateBrand = async (
    brandId: string,
    input: BrandFormInput,
    redirectRoute: AppRoute,
  ) => {
    setSubmitting(true);
    setFormError(null);
    try {
      const { brand } = await api.updateBrand(brandId, input);
      clearAllDirtySourcesSync();
      await refreshOverview();
      showToast('success', `Updated ${brand.brandName}.`);
      commitNavigation(redirectRoute);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update brand.';
      setFormError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!brandToDelete) return;
    setDeleting(true);
    try {
      const deletedName = brandToDelete.brandName;
      const deletedId = brandToDelete.id;
      await api.deleteBrand(deletedId);
      setBrandToDelete(null);
      clearAllDirtySourcesSync();
      await refreshOverview();
      showToast('success', `Deleted ${deletedName}.`);
      if (
        (route.view === 'brand-workspace' || route.view === 'brand-edit') &&
        route.brandId === deletedId
      ) {
        commitNavigation({ view: 'brands' });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to delete brand.';
      showToast('error', message);
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveProfile = async (patch: Partial<UserProfile>) => {
    try {
      const { profile: updated } = await api.updateProfile(patch);
      setProfile(updated);
      showToast('success', 'Workspace profile updated.');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update profile.';
      showToast('error', message);
    }
  };

  const breadcrumbs = useMemo(() => {
    switch (route.view) {
      case 'dashboard':
        return [{ label: 'Dashboard' }];
      case 'brands':
        return [
          { label: 'Dashboard', route: { view: 'dashboard' } as AppRoute },
          { label: 'My Brands' },
        ];
      case 'brand-new':
        return [
          { label: 'My Brands', route: { view: 'brands' } as AppRoute },
          { label: 'Create New Brand' },
        ];
      case 'brand-edit':
        return [
          { label: 'My Brands', route: { view: 'brands' } as AppRoute },
          {
            label: activeBrand?.brandName ?? 'Brand',
            route: activeBrand
              ? ({
                  view: 'brand-workspace',
                  brandId: activeBrand.id,
                  section: 'overview',
                } as AppRoute)
              : undefined,
          },
          { label: 'Edit Brand' },
        ];
      case 'brand-workspace':
        return [
          { label: 'My Brands', route: { view: 'brands' } as AppRoute },
          {
            label: activeBrand?.brandName ?? 'Brand Workspace',
            route: activeBrand
              ? ({
                  view: 'brand-workspace',
                  brandId: activeBrand.id,
                  section: 'overview',
                } as AppRoute)
              : undefined,
          },
          ...(route.section !== 'overview'
            ? [{ label: SECTION_LABELS[route.section] }]
            : []),
        ];
      case 'content-studio':
        return [
          { label: 'Dashboard', route: { view: 'dashboard' } as AppRoute },
          { label: 'Content Studio' },
        ];
      case 'writing-styles':
        return [
          { label: 'Dashboard', route: { view: 'dashboard' } as AppRoute },
          { label: 'Writing Styles' },
        ];
      case 'prompt-library':
        return [
          { label: 'Dashboard', route: { view: 'dashboard' } as AppRoute },
          { label: 'Prompt Library' },
        ];
      case 'settings':
        return [
          { label: 'Dashboard', route: { view: 'dashboard' } as AppRoute },
          { label: 'Settings' },
        ];
    }
  }, [route, activeBrand]);

  const topBarAction =
    route.view === 'dashboard' ||
    route.view === 'brands' ||
    route.view === 'brand-new' ||
    route.view === 'brand-edit'
      ? undefined
      : {
          label: 'Create New Brand',
          onClick: () => handleNavigate({ view: 'brand-new' }),
        };

  if (auth.loading) {
    return <main className="flex min-h-screen items-center justify-center bg-white text-sm text-slate-500">Loading your private workspace…</main>;
  }
  if (!auth.session) return <LoginView />;

  return (
    <VoiceRecordingProvider
      activeBrandId={activeBrand?.id ?? null}
      activeBrandName={activeBrand?.brandName ?? null}
      activeBrandIndustry={activeBrand?.industry ?? null}
    >
      <AppShell
        currentRoute={route}
        breadcrumbs={breadcrumbs}
        primaryAction={topBarAction}
        profile={profile}
        onNavigate={handleNavigate}
        onSignOut={() => {
          if (dirtySourcesRef.current.size > 0) {
            requestConfirmDiscard(
              () => {
                clearAllDirtySourcesSync();
                void auth.signOut();
              },
              {
                title: 'Discard unsaved changes and sign out?',
                description:
                  'You have unsaved changes. Signing out now will discard your edits.',
                confirmLabel: 'Discard & Sign Out',
              },
            );
            return;
          }
          void auth.signOut();
        }}
      >
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {route.view === 'dashboard' && (
          <DashboardView
            brands={brands}
            activities={activities}
            profile={profile}
            loading={loading}
            onNavigate={handleNavigate}
          />
        )}

        {route.view === 'brands' && (
          <MyBrandsView
            brands={brands}
            loading={loading}
            onNavigate={handleNavigate}
            onRequestDelete={(brand) => setBrandToDelete(brand)}
          />
        )}

        {route.view === 'brand-new' && (
          <BrandFormView
            mode="create"
            submitting={submitting}
            serverError={formError}
            onDirtyChange={handleBrandFormDirtyChange}
            onSubmit={handleCreateBrand}
            onCancel={() =>
              handleNavigate(
                brands.length > 0 ? { view: 'brands' } : { view: 'dashboard' },
              )
            }
          />
        )}

        {route.view === 'brand-edit' && (
          <>
            {loading ? (
              <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
            ) : activeBrand ? (
              <BrandFormView
                mode="edit"
                initialBrand={activeBrand}
                submitting={submitting}
                serverError={formError}
                onDirtyChange={handleBrandFormDirtyChange}
                onSubmit={(input) =>
                  handleUpdateBrand(activeBrand.id, input, {
                    view: 'brand-workspace',
                    brandId: activeBrand.id,
                    section: 'overview',
                  })
                }
                onCancel={() =>
                  handleNavigate({
                    view: 'brand-workspace',
                    brandId: activeBrand.id,
                    section: 'overview',
                  })
                }
              />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                <h1 className="text-lg font-semibold text-slate-900">
                  Brand not found
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  The requested brand may have been removed.
                </p>
                <button
                  type="button"
                  onClick={() => handleNavigate({ view: 'brands' })}
                  className="mt-4 inline-flex min-h-[40px] items-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  Back to My Brands
                </button>
              </div>
            )}
          </>
        )}

        {route.view === 'brand-workspace' && (
          <>
            {loading ? (
              <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
            ) : activeBrand ? (
              <BrandWorkspaceView
                brand={activeBrand}
                activities={brandActivities}
                section={route.section}
                submitting={submitting}
                serverError={formError}
                onSelectSection={(section) =>
                  handleNavigate({
                    view: 'brand-workspace',
                    brandId: activeBrand.id,
                    section,
                  })
                }
                onNavigate={handleNavigate}
                onUpdateBrand={(input) =>
                  handleUpdateBrand(activeBrand.id, input, {
                    view: 'brand-workspace',
                    brandId: activeBrand.id,
                    section: 'overview',
                  })
                }
                onModuleSaved={async () => {
                  await refreshOverview();
                }}
                onWorkspaceRefresh={async () => {
                  await refreshOverview();
                }}
                onToast={showToast}
                onRequestDelete={(brand) => setBrandToDelete(brand)}
                onDirtySourceChange={setDirtySource}
                onRequestConfirmDiscard={requestConfirmDiscard}
              />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                <h1 className="text-lg font-semibold text-slate-900">
                  Workspace not found
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  This brand workspace does not exist or has been deleted.
                </p>
                <button
                  type="button"
                  onClick={() => handleNavigate({ view: 'brands' })}
                  className="mt-4 inline-flex min-h-[40px] items-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  View My Brands
                </button>
              </div>
            )}
          </>
        )}

        {route.view === 'content-studio' && (
          <ContentStudioGlobalView brands={brands} onNavigate={handleNavigate} />
        )}

        {route.view === 'writing-styles' && (
          <WritingStylesView onNavigate={handleNavigate} />
        )}

        {route.view === 'prompt-library' && (
          <PromptLibraryView onNavigate={handleNavigate} />
        )}

        {route.view === 'settings' && (
          <SettingsView
            profile={profile}
            storage={storage}
            onSaveProfile={handleSaveProfile}
          />
        )}
      </AppShell>

      {/* Delete Brand Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(brandToDelete)}
        title={`Delete ${brandToDelete?.brandName ?? 'brand'}?`}
        description="This permanently deletes the brand profile and its workspace records. You cannot undo this action."
        confirmLabel="Delete Brand"
        variant="danger"
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setBrandToDelete(null);
        }}
      />

      {/* Unsaved Changes Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(pendingConfirmation)}
        title={pendingConfirmation?.title ?? 'Discard unsaved changes?'}
        description={
          pendingConfirmation?.description ??
          'You have unsaved changes. Leaving now will discard your edits.'
        }
        confirmLabel={pendingConfirmation?.confirmLabel ?? 'Discard Changes'}
        cancelLabel={pendingConfirmation?.cancelLabel ?? 'Continue Editing'}
        variant="primary"
        onConfirm={() => {
          const current = pendingConfirmationRef.current;
          pendingConfirmationRef.current = null;
          setPendingConfirmation(null);
          current?.onConfirm();
        }}
        onCancel={() => {
          const current = pendingConfirmationRef.current;
          pendingConfirmationRef.current = null;
          setPendingConfirmation(null);
          current?.onCancel?.();
        }}
      />
    </VoiceRecordingProvider>
  );
}

export default App;
