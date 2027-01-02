"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PendingLink } from "@/components/navigation-progress";
import { authClient, useSession } from "@/lib/auth-client";
import {
  buildChatWebSocketUrl,
  createGuestProfile,
  loadGuestProfile,
  saveGuestProfile,
  type GuestProfile,
} from "@/lib/chat-identity";
import { useWebSocket, type WebSocketStatus } from "@/hooks/use-websocket";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Surface } from "@/components/ui/surface";
import { Tag, type TagTone } from "@/components/ui/tag";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import type { PresenceUser } from "@app/shared";
import { UserAvatar } from "@/components/avatar/user-avatar";

interface ChatMessage {
  userId: string;
  userName: string;
  isGuest: boolean;
  /** The sender's stored avatar (null for guests). */
  avatarSvg?: string | null;
  body: string;
  timestamp: number;
}

const TOPIC = "chat:general";

/**
 * Keeps any message inside the WebSocket service's 16 KB frame limit
 * (apps/ws), past which it closes the connection instead of delivering it.
 */
const MAX_MESSAGE_LENGTH = 2000;

const STATUS_LABEL: Record<WebSocketStatus, string> = {
  connecting: "Connecting...",
  connected: "Connected",
  reconnecting: "Reconnecting...",
  offline: "Offline",
};

const STATUS_TONE: Record<WebSocketStatus, TagTone> = {
  connecting: "yellow",
  connected: "green",
  reconnecting: "orange",
  offline: "red",
};

export function ChatPage() {
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const [guestProfile, setGuestProfile] = useState<GuestProfile | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<PresenceUser[]>([]);
  const [input, setInput] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isPending || session) {
      return;
    }

    startTransition(() => {
      setGuestProfile(loadGuestProfile());
    });
  }, [isPending, session]);

  const currentIdentity = session
    ? {
        userId: session.user.id,
        userName: session.user.name,
        isGuest: false,
      }
    : guestProfile
      ? {
          userId: `guest:${guestProfile.id}`,
          userName: guestProfile.name,
          isGuest: true,
        }
      : null;

  const { connected, status, sendMessage } = useWebSocket({
    topics: [TOPIC],
    url: currentIdentity?.isGuest
      ? buildChatWebSocketUrl(guestProfile)
      : currentIdentity
        ? buildChatWebSocketUrl()
        : null,
    enabled: Boolean(currentIdentity),
    onEvent: (_topic, data) => {
      const msg = data as { type: string } & ChatMessage;
      if (msg.type === "chat:message") {
        setMessages((prev) => [...prev, msg]);
      }
    },
    onPresence: (_topic, users) => {
      setOnlineUsers(users);
    },
  });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const body = input.trim();
    if (!body || !currentIdentity) return;
    sendMessage(TOPIC, { body });
    setInput("");
  }

  function handleRandomizeGuest() {
    const nextProfile = createGuestProfile();
    saveGuestProfile(nextProfile);
    setGuestProfile(nextProfile);
  }

  if (isPending || !currentIdentity) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-text-muted">Loading chat...</div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-4xl flex-col px-4 py-6 md:py-8">
      <Surface className="mb-5 flex flex-col gap-4 p-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="font-display text-2xl text-text">
            Lobby Chat
          </h1>
          <p className="mt-2 flex items-center gap-2 text-sm text-text-muted">
            <Tag tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Tag>
            <span className="font-mono">#{TOPIC.split(":")[1]}</span>
          </p>
          {onlineUsers.length > 0 && (
            <p className="mt-1 text-sm text-text-muted">
              {onlineUsers.length} online
              {" · "}
              {onlineUsers
                .map((u) => (u.isGuest ? `${u.name} (guest)` : u.name))
                .join(", ")}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ThemeToggle />
          {session ? (
            <>
              <PendingLink href="/dashboard">
                <Button variant="secondary" size="sm">
                  Dashboard
                </Button>
              </PendingLink>
              <Button
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await authClient.signOut();
                  router.push("/auth/login");
                }}
              >
                Log out
              </Button>
            </>
          ) : (
            <Link href="/auth/login">
              <Button variant="secondary" size="sm">
                Log in
              </Button>
            </Link>
          )}
        </div>
      </Surface>

      <Surface className="mb-5 grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <Input
          label="Name"
          value={currentIdentity.userName}
          readOnly
          className="cursor-default"
        />
        {currentIdentity.isGuest ? (
          <Button type="button" variant="secondary" onClick={handleRandomizeGuest}>
            Randomize guest
          </Button>
        ) : (
          <div className="rounded-[var(--radius-md)] border border-border bg-fill-blue px-3 py-2 text-sm font-semibold text-on-fill">
            Signed in as {currentIdentity.userName}
          </div>
        )}
      </Surface>

      <Surface className="flex-1 overflow-y-auto p-4">
        {messages.length === 0 && (
          <p className="py-8 text-center text-sm text-text-faint">
            No messages yet. Send one to verify the websocket flow end to end.
          </p>
        )}
        {messages.map((msg, i) => {
          const isMe = msg.userId === currentIdentity.userId;
          return (
            <div
              key={`${msg.timestamp}-${i}`}
              className={`mb-3 flex items-end gap-2 ${isMe ? "flex-row-reverse" : "flex-row"}`}
            >
              <UserAvatar svg={msg.avatarSvg} name={msg.userName} size={28} />
              <div
                className={`max-w-[80%] rounded-[var(--radius-lg)] border border-border px-4 py-2 text-sm shadow-control ${
                  isMe
                    ? "rounded-br-none bg-primary text-primary-text"
                    : "rounded-bl-none bg-bg-card text-text"
                }`}
              >
                <div
                  className={`mb-1 font-mono text-xs font-bold ${
                    isMe ? "text-primary-text/75" : "text-text-muted"
                  }`}
                >
                  {msg.userName}
                  {msg.isGuest ? " (guest)" : ""}
                </div>
                {msg.body}
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </Surface>

      <form onSubmit={handleSend} className="mt-5 flex gap-3">
        <Input
          aria-label="Message"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Type a message..."
          maxLength={MAX_MESSAGE_LENGTH}
          autoFocus
          wrapperClassName="flex-1"
        />
        <Button type="submit" disabled={!connected || !input.trim()}>
          Send
        </Button>
      </form>
    </div>
  );
}
