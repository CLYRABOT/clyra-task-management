import { HocuspocusProvider } from "@hocuspocus/provider";
import { useEffect, useState } from "react";
import { IndexeddbPersistence } from "y-indexeddb";
import * as Y from "yjs";
import { LOCAL_PREFIX } from "./local-docs.ts";

export type CollabDoc = {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  /** False once the server says this user may only read. */
  canEdit: boolean;
  /** Connected and in sync with the server. */
  live: boolean;
};

export type CollabState =
  { status: "loading" } | { status: "denied" } | ({ status: "ready" } & CollabDoc);

/**
 * How long a document with no local copy waits for the server before the editor opens anyway.
 * Waiting avoids showing an empty editor that fills a moment later; not waiting forever means a
 * slow or broken connection never stops anyone from typing (edits merge when it comes back).
 */
const SERVER_WAIT_MS = 1500;

function collabUrl(): string {
  const { protocol, host } = window.location;
  return `${protocol === "https:" ? "wss" : "ws"}://${host}/collab`;
}

/**
 * One co-edited document, local-first: a copy is kept in IndexedDB, so the editor opens at once
 * (also offline) and what is typed while disconnected is kept and merged on reconnect. The
 * collab socket (authenticated by the session cookie) syncs it with the server and other people.
 */
export function useCollabDoc(name: string): CollabState {
  const [state, setState] = useState<CollabState>({ status: "loading" });

  useEffect(() => {
    let disposed = false;
    const doc = new Y.Doc();
    const local = new IndexeddbPersistence(`${LOCAL_PREFIX}${name}`, doc);
    let canEdit = true;
    let live = false;
    let opened = false;

    const publish = () => {
      if (disposed || !opened) return;
      setState({ status: "ready", doc, provider, canEdit, live });
    };
    const open = () => {
      opened = true;
      publish();
    };

    const provider = new HocuspocusProvider({
      url: collabUrl(),
      name,
      document: doc,
      onAuthenticated: ({ scope }) => {
        canEdit = scope === "read-write";
        publish();
      },
      onSynced: ({ state: synced }) => {
        live = synced;
        if (synced) open();
        else publish();
      },
      onDisconnect: () => {
        live = false;
        publish();
      },
      onAuthenticationFailed: () => {
        // No access (or the issue is gone): forget the local copy too.
        disposed = true;
        void local.clearData();
        setState({ status: "denied" });
      },
    });

    void local.whenSynced.then(() => {
      if (doc.getXmlFragment("default").length > 0) open();
    });
    const timer = setTimeout(open, SERVER_WAIT_MS);

    return () => {
      disposed = true;
      clearTimeout(timer);
      provider.destroy();
      void local.destroy();
      doc.destroy();
    };
  }, [name]);

  return state;
}
