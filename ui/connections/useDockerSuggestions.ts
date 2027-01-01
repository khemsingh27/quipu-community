"use client";

import { useState } from "react";
import { useStudioApi, useStudioFetch } from "../api/transport";
import { useConnectionsUI } from "./connectionsStore";
import type { DockerSuggestionsResponse } from "./connectionsTypes";
import type { DockerSuggestion } from "./model";

/**
 * The Docker databases offered as one-click connections: the detected list
 * minus the ones dismissed this session, and the action that saves one.
 * `refetch` reloads the saved connections list once a suggestion is added.
 */
export function useDockerSuggestions({ refetch, showToast }: { refetch: () => Promise<void>; showToast: (msg: string) => void }) {
  const { data: dockerData, refetch: refetchDocker } = useStudioApi<DockerSuggestionsResponse>("/connections/docker-suggestions");
  const studioFetch = useStudioFetch();
  const dismissedDockerIds = useConnectionsUI((s) => s.dismissedDockerIds);
  const dismissDocker = useConnectionsUI((s) => s.dismissDocker);
  const [addingDockerId, setAddingDockerId] = useState<string | null>(null);

  const dockerSuggestions = (dockerData?.suggestions ?? []).filter((s) => !dismissedDockerIds.includes(s.containerId));

  /** Accepts a detected Docker database as a new saved connection — its real password is read fresh server-side, never through this call. */
  async function addDockerSuggestion(suggestion: DockerSuggestion) {
    setAddingDockerId(suggestion.containerId);
    try {
      const res = await studioFetch(`/connections/docker-suggestions/${encodeURIComponent(suggestion.containerId)}`, { method: "POST" });
      const body = await res.json();
      if (!body.success) throw new Error(body.message ?? "Could not add this connection");
      dismissDocker(suggestion.containerId);
      showToast(`Added “${suggestion.containerName}” from Docker`);
      void refetch();
      void refetchDocker();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setAddingDockerId(null);
    }
  }

  return { dockerSuggestions, addingDockerId, addDockerSuggestion, dismissDocker };
}
