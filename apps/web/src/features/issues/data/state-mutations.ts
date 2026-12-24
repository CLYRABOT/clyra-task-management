/**
 * Workflow status writes for team settings, optimistic like the other mutations. Deleting a
 * status moves its issues to the replacement locally too, as the server does.
 */
import { newId, type SyncedWorkflowState, type WorkflowStateType } from "@clyra/domain";
import { engineFor } from "./sync.ts";

export function createWorkflowState(
  workspaceId: string,
  input: { teamId: string; name: string; type: WorkflowStateType; color: string },
): Promise<SyncedWorkflowState> {
  const engine = engineFor(workspaceId);
  const siblings = (
    engine.collections.workflow_state.toArray as unknown as SyncedWorkflowState[]
  ).filter((s) => s.teamId === input.teamId);
  const state: SyncedWorkflowState = {
    id: newId(),
    workspaceId,
    teamId: input.teamId,
    name: input.name.trim(),
    type: input.type,
    color: input.color.toLowerCase(),
    position: Math.max(-1, ...siblings.map((s) => s.position)) + 1,
  };
  const { workspaceId: _w, position: _p, ...data } = state;
  return engine
    .mutate([{ op: "create", model: "workflow_state", data }], () => {
      engine.collections.workflow_state.insert(state);
    })
    .then(() => state);
}

export function updateWorkflowState(
  workspaceId: string,
  stateId: string,
  patch: { name?: string; color?: string; position?: number },
) {
  const engine = engineFor(workspaceId);
  return engine.mutate(
    [{ op: "update", model: "workflow_state", id: stateId, data: patch }],
    () => {
      engine.collections.workflow_state.update(stateId, (d) => {
        Object.assign(d, patch);
      });
    },
  );
}

export function deleteWorkflowState(
  workspaceId: string,
  stateId: string,
  replacementStateId: string,
) {
  const engine = engineFor(workspaceId);
  return engine.mutate(
    [{ op: "delete", model: "workflow_state", id: stateId, data: { replacementStateId } }],
    () => {
      for (const issue of engine.collections.issue.toArray)
        if (issue.stateId === stateId)
          engine.collections.issue.update(issue.id, (d) => {
            d.stateId = replacementStateId;
          });
      engine.collections.workflow_state.delete(stateId);
    },
  );
}
