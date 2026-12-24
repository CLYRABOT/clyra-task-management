import { HocuspocusProvider } from "@hocuspocus/provider";
import { useEffect, useState } from "react";

export type CollabState =
  | { status: "connecting"; provider: null }
  | { status: "denied"; provider: null }
  | { status: "ready"; provider: HocuspocusProvider; canEdit: boolean };

function collabUrl(): string {
  const { protocol, host } = window.location;
  return `${protocol === "https:" ? "wss" : "ws"}://${host}/collab`;
}

/**
 * Opens one co-edited document on the collab socket (the session cookie authenticates it) and
 * reports when its first sync is done. The provider reconnects by itself and merges what was
 * typed meanwhile; it is closed when the component unmounts or the document changes.
 */
export function useCollabDoc(name: string): CollabState {
  const [state, setState] = useState<CollabState>({ status: "connecting", provider: null });

  useEffect(() => {
    setState({ status: "connecting", provider: null });
    const provider = new HocuspocusProvider({
      url: collabUrl(),
      name,
      onSynced: ({ state: synced }) => {
        if (!synced) return;
        setState({
          status: "ready",
          provider,
          canEdit: provider.authorizedScope === "read-write",
        });
      },
      onAuthenticationFailed: () => setState({ status: "denied", provider: null }),
    });
    return () => provider.destroy();
  }, [name]);

  return state;
}
