"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Article } from "@/lib/types/database";
import { ArticleContent } from "@/app/article/[slug]/ArticleContent";
import { createClient } from "@/lib/supabase/client";
import type { RecapAccess } from "@/lib/meeting-recaps/shared";
export function MeetingRecapReader({ article }: { article: Article }) {
  const [access, setAccess] = useState<RecapAccess | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<Promise<RecapAccess> | null>(null);
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; pending.current = null; }, []);
  const load = useCallback(async (version = generation.current) => {
    if (version !== generation.current) return;
    let request: Promise<RecapAccess> | null = null;
    try {
      if (!pending.current)
        pending.current = fetch("/api/meeting-recaps/read", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ articleId: article.id }),
          cache: "no-store",
        }).then(async (response) => {
          if (!response.ok) throw new Error("Could not check access");
          return response.json();
        });
      request = pending.current;
      const result = await request;
      if (version !== generation.current) return;
      if (result.article.id !== article.id) throw new Error("Recap response changed");
      setAccess(result);
      setError("");
    } catch {
      if (version === generation.current)
        setError("We couldn’t check your recap access. Please try again.");
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [article.id]);
  useEffect(() => {
    const version = ++generation.current;
    pending.current = null;
    void load(version);
    const {
      data: { subscription },
    } = createClient().auth.onAuthStateChange((event) => {
      if (event !== "INITIAL_SESSION") {
        const next = ++generation.current;
        pending.current = null;
        setAccess(null);
        setTimeout(() => void load(next), 0);
      }
    });
    return () => { invalidate(); subscription.unsubscribe(); };
  }, [load, invalidate]);
  const currentAccess = access?.article.id === article.id ? access : null;
  return (
    <>
      {!currentAccess && (
        <div className="border-b bg-[#f2f7f8] px-4 py-3 text-center text-sm text-[#284f5c]">
          {error ? (
            <>
              {error}{" "}
              <button className="underline" onClick={() => void load()}>
                Retry
              </button>
            </>
          ) : (
            "Checking your Meeting Recaps access…"
          )}
        </div>
      )}
      <ArticleContent
        key={article.id + ":" + (currentAccess?.mode || "loading")}
        initialArticle={currentAccess?.article || article}
        slug={article.slug}
        recapAccess={currentAccess || undefined}
      />
    </>
  );
}
