// A catalog row can identify a child before DSH discovers its address. The
// row alone is not a continuation capability and must never imply a root.
export function pickerSessionMode(sessionId, session, row) {
  if (!sessionId || session?.sessionId !== sessionId || session.removed !== false || row?.id !== sessionId) return null;
  if (session.subagent === null) return row.origin === 'subagent' ? null : 'root';
  const address = session.subagent?.address;
  return row.origin === 'subagent' && address?.mode === 'continuable' && address.childSessionId === sessionId
    && address.parentSessionId && address.parentSessionId !== sessionId
    && (row.parentId === undefined || row.parentId === address.parentSessionId) ? 'child' : null;
}

// Both supported directories re-read sessions.subagentAddress() at select
// time. It may still say "unknown" after the snapshot resolved a child mode.
// Recheck the same binding and routing decision before any action, including
// deferred slider commits and the second (default) part of a Team change.
export function sessionModeReader(sessions, sessionId, isActive) {
  const binding = sessions.binding(sessionId);
  return () => {
    if (!isActive() || !binding || sessions.binding(sessionId) !== binding) return null;
    const session = binding.session.getSnapshot();
    const mode = pickerSessionMode(sessionId, session, sessions.list.getSnapshot()?.byId?.[sessionId]);
    const route = sessions.subagentAddress(sessionId);
    if (mode === 'root') return route === undefined ? mode : null;
    if (mode !== 'child' || route?.mode !== 'continuable' || route.childSessionId !== sessionId
        || route.parentSessionId !== session.subagent.address.parentSessionId) return null;
    return mode;
  };
}

export function pickerAccess(mode, catalog, ordinary, child) {
  if (catalog !== true) return false;
  return (mode === 'root' && ordinary === true) || (mode === 'child' && child === true);
}
