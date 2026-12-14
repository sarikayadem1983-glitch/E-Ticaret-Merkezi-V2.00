"use client";

import { useQuery } from "@tanstack/react-query";
import {
  assistantKey,
  loadAssistant,
  type AssistantIdentity,
} from "@/lib/ai-assistant";

export function useAssistant(identity: AssistantIdentity) {
  return useQuery({
    queryKey: assistantKey(identity),
    queryFn: async ({ signal }) => {
      const result = await loadAssistant(identity.companyId);
      signal.throwIfAborted();
      return result;
    },
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
}
