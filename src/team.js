// The newer DSH menu saves two different things, in order. A default failure
// must not turn a successful session change into a failure or trigger a retry.
async function saveTeamDefault(scope, enabled, isActive) {
  try {
    const forms = scope.get('configForms');
    const form = forms?.get?.('agent-team');
    if (form?.getSnapshot?.()?.status === 'loading') {
      await forms.describe?.()?.ensure?.();
      if (!isActive() || scope.get('configForms')?.get?.('agent-team') !== form) return false;
    }
    // Only settings explicitly exposed for live edits can be changed. Older
    // versions also have configForms, but do not expose this field there.
    const state = form?.getSnapshot?.();
    if (state?.status !== 'ready' || state.writable !== true || typeof state.value?.defaultEnabled !== 'boolean') return false;
    return await form.set('defaultEnabled', enabled) === true;
  } catch {
    return false;
  }
}

export function teamControls(scope, sessionId, isActive) {
  // Cordis 4.3 accepts both spellings. Prefer the new namespace; the legacy
  // lookup is session-only, even if an older profile also has settings.
  const savesTeamDefault = typeof scope.get('remote:agentTeams')?.setEnabled === 'function';
  const service = savesTeamDefault ? 'remote:agentTeams' : 'remote.agentTeams';
  if (!savesTeamDefault && typeof scope.get(service)?.setEnabled !== 'function') return {};
  return {
    savesTeamDefault,
    async setTeamEnabled(enabled, canEditSettings) {
      if (!isActive()) return;
      const result = await scope.get(service)?.setEnabled?.(sessionId, enabled);
      if (!result?.ok || !savesTeamDefault) return result;
      const defaultSaved = isActive() && canEditSettings === true && await saveTeamDefault(scope, enabled, isActive);
      return { ok: true, defaultSaved };
    },
  };
}
