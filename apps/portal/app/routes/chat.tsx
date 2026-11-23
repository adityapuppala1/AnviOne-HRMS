import { useState, useRef, useEffect, type FormEvent, type KeyboardEvent } from "react";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { PaperPlaneTilt } from "@phosphor-icons/react/dist/csr/PaperPlaneTilt";
import { Hash } from "@phosphor-icons/react/dist/csr/Hash";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { MagnifyingGlass } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { ArrowLeft } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { UserPlus } from "@phosphor-icons/react/dist/csr/UserPlus";
import { ChatCircleDots } from "@phosphor-icons/react/dist/csr/ChatCircleDots";
import { Users } from "@phosphor-icons/react/dist/csr/Users";
import {
  Avatar,
  Button,
  DialogPanel,
  Input,
  LoadingState,
  Select,
  TextArea,
} from "@anvi/ui";
import {
  chatChannelSchema,
  chatMessageSchema,
} from "@anvi/contracts";
import {
  api,
  useChatChannels,
  useChatMessages,
  useColleagues,
} from "../lib/api";
import { useWorkspace } from "./workspace";
import "../components/chat.css";

const QUICK_EMOJIS = ["👍", "🎉", "❤️", "👏", "🚀", "🙌", "😊"];

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return "";
  }
}

export default function ChatPage() {
  const { me } = useWorkspace();
  const client = useQueryClient();

  const channelsQuery = useChatChannels(Boolean(me.employeeId));
  const channels = channelsQuery.data ?? [];

  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);

  // Modals
  const [showNewDm, setShowNewDm] = useState(false);
  const [dmSearch, setDmSearch] = useState("");
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [channelError, setChannelError] = useState("");

  const colleaguesQuery = useColleagues(showNewDm);
  const colleagues = colleaguesQuery.data ?? [];

  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Set default active channel to first channel (e.g. general) if none selected
  useEffect(() => {
    if (!activeChannelId && channels.length > 0) {
      setActiveChannelId(channels[0]!.id);
    }
  }, [channels, activeChannelId]);

  const activeChannel = channels.find((c) => c.id === activeChannelId) ?? null;

  const channelPlaceholder = activeChannel
    ? activeChannel.channelType === "direct"
      ? `Message ${activeChannel.name}... (Shift+Enter for new line)`
      : `Message #${activeChannel.name}... (Shift+Enter for new line)`
    : "Type a message...";

  const messagesQuery = useChatMessages(activeChannelId);
  const messages = messagesQuery.data ?? [];

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  // Mark channel as read when messages load
  useEffect(() => {
    if (activeChannelId && activeChannel && activeChannel.unreadCount > 0) {
      void api(`/chat/channels/${activeChannelId}/read`, z.unknown(), {
        method: "POST",
        headers: { "X-CSRF-Token": me.csrfToken },
      }).then(() => {
        void client.invalidateQueries({ queryKey: ["chat", "channels"] });
      });
    }
  }, [activeChannelId, activeChannel?.unreadCount, me.csrfToken, client]);

  // Filter channels
  const filteredChannels = channels.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      (c.description && c.description.toLowerCase().includes(q))
    );
  });

  const publicChannels = filteredChannels.filter((c) => c.channelType !== "direct");
  const directChannels = filteredChannels.filter((c) => c.channelType === "direct");

  // Filter colleagues for DM modal
  const filteredColleagues = colleagues.filter((col) => {
    if (!dmSearch.trim()) return true;
    const q = dmSearch.toLowerCase();
    return (
      col.name.toLowerCase().includes(q) ||
      (col.jobTitle && col.jobTitle.toLowerCase().includes(q)) ||
      (col.department && col.department.toLowerCase().includes(q))
    );
  });

  async function handleSendMessage(e?: FormEvent) {
    if (e) e.preventDefault();
    const text = messageText.trim();
    if (!text || !activeChannelId || sending) return;

    setSending(true);
    try {
      await api(
        `/chat/channels/${activeChannelId}/messages`,
        chatMessageSchema,
        {
          method: "POST",
          headers: { "X-CSRF-Token": me.csrfToken },
          body: JSON.stringify({ message: text }),
        },
      );
      setMessageText("");
      await Promise.all([
        client.invalidateQueries({ queryKey: ["chat", "messages", activeChannelId] }),
        client.invalidateQueries({ queryKey: ["chat", "channels"] }),
      ]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSendMessage();
    }
  }

  async function handleStartDm(recipientEmployeeId: string) {
    try {
      const channel = await api(
        "/chat/direct",
        chatChannelSchema,
        {
          method: "POST",
          headers: { "X-CSRF-Token": me.csrfToken },
          body: JSON.stringify({ recipientEmployeeId }),
        },
      );
      setShowNewDm(false);
      setDmSearch("");
      await client.invalidateQueries({ queryKey: ["chat", "channels"] });
      setActiveChannelId(channel.id);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Could not start direct chat.");
    }
  }

  async function handleCreateChannel(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setChannelError("");
    setCreatingChannel(true);

    const fd = new FormData(e.currentTarget);
    const name = String(fd.get("name") ?? "").trim().toLowerCase().replace(/\s+/g, "-");
    const description = String(fd.get("description") ?? "").trim() || undefined;
    const channelType = (String(fd.get("channelType") ?? "public") as "public" | "department");

    try {
      const channel = await api(
        "/chat/channels",
        chatChannelSchema,
        {
          method: "POST",
          headers: { "X-CSRF-Token": me.csrfToken },
          body: JSON.stringify({ name, description, channelType }),
        },
      );
      setShowNewChannel(false);
      await client.invalidateQueries({ queryKey: ["chat", "channels"] });
      setActiveChannelId(channel.id);
    } catch (err) {
      setChannelError(err instanceof Error ? err.message : "Failed to create channel.");
    } finally {
      setCreatingChannel(false);
    }
  }

  function appendEmoji(emoji: string) {
    setMessageText((prev) => (prev ? `${prev} ${emoji}` : emoji));
  }

  return (
    <div className="chat-page">
      <div className={`chat-container ${activeChannelId ? "chat-active" : ""}`}>
        {/* Left Sidebar */}
        <aside className="chat-sidebar">
          <div className="chat-sidebar-header">
            <h1 className="chat-sidebar-title">
              <ChatCircleDots size={22} weight="duotone" />
              <span>Team Chat</span>
            </h1>
            <div className="chat-sidebar-actions">
              <Button
                variant="ghost"
                aria-label="New direct message"
                onPress={() => setShowNewDm(true)}
              >
                <UserPlus size={18} />
              </Button>
              <Button
                variant="ghost"
                aria-label="Create channel"
                onPress={() => setShowNewChannel(true)}
              >
                <Plus size={18} />
              </Button>
            </div>
          </div>

          <div className="chat-search-wrap">
            <MagnifyingGlass size={16} className="chat-search-icon" />
            <input
              type="search"
              className="chat-search-input"
              placeholder="Search channels or chats..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="chat-channel-list">
            {/* Public Channels */}
            <div className="chat-section-group">
              <div className="chat-section-header">
                <span>Channels ({publicChannels.length})</span>
                <button
                  type="button"
                  className="chat-section-add-btn"
                  title="Create channel"
                  onClick={() => setShowNewChannel(true)}
                >
                  <Plus size={14} />
                </button>
              </div>

              {publicChannels.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`chat-item-btn ${activeChannelId === c.id ? "active" : ""}`}
                  onClick={() => setActiveChannelId(c.id)}
                >
                  <span className="chat-item-icon">
                    <Hash size={18} weight="bold" />
                  </span>
                  <div className="chat-item-content">
                    <div className="chat-item-name-row">
                      <span className="chat-item-name">{c.name}</span>
                      {c.unreadCount > 0 && (
                        <span className="chat-unread-badge">{c.unreadCount}</span>
                      )}
                    </div>
                    {c.lastMessage && (
                      <div className="chat-item-sub">
                        {c.lastMessage.senderName.split(" ")[0]}: {c.lastMessage.message}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>

            {/* Direct Messages */}
            <div className="chat-section-group">
              <div className="chat-section-header">
                <span>Direct Messages ({directChannels.length})</span>
                <button
                  type="button"
                  className="chat-section-add-btn"
                  title="Message a teammate"
                  onClick={() => setShowNewDm(true)}
                >
                  <UserPlus size={14} />
                </button>
              </div>

              {directChannels.map((c) => {
                const initials =
                  c.otherMember?.initials ??
                  c.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2);

                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`chat-item-btn ${activeChannelId === c.id ? "active" : ""}`}
                    onClick={() => setActiveChannelId(c.id)}
                  >
                    <span className="chat-item-icon">
                      <Avatar initials={initials} size="small" />
                    </span>
                    <div className="chat-item-content">
                      <div className="chat-item-name-row">
                        <span className="chat-item-name">{c.name}</span>
                        {c.unreadCount > 0 && (
                          <span className="chat-unread-badge">{c.unreadCount}</span>
                        )}
                      </div>
                      {c.lastMessage ? (
                        <div className="chat-item-sub">{c.lastMessage.message}</div>
                      ) : c.otherMember?.jobTitle ? (
                        <div className="chat-item-sub">{c.otherMember.jobTitle}</div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Right Chat Main */}
        <main className="chat-main">
          {activeChannel ? (
            <>
              {/* Header */}
              <div className="chat-main-header">
                <Button
                  variant="icon"
                  className="chat-back-mobile"
                  aria-label="Back to channels"
                  onPress={() => setActiveChannelId(null)}
                >
                  <ArrowLeft size={18} />
                </Button>

                {activeChannel.channelType === "direct" && activeChannel.otherMember ? (
                  <Avatar initials={activeChannel.otherMember.initials} size="normal" />
                ) : (
                  <span className="chat-item-icon">
                    <Hash size={24} weight="bold" />
                  </span>
                )}

                <div className="chat-header-info">
                  <h2 className="chat-header-title">{activeChannel.name}</h2>
                  <p className="chat-header-desc">
                    {activeChannel.channelType === "direct" && activeChannel.otherMember
                      ? activeChannel.otherMember.jobTitle ?? "Colleague"
                      : activeChannel.description ?? "Team channel"}
                  </p>
                </div>
              </div>

              {/* Message Feed */}
              <div className="chat-messages">
                {messagesQuery.isLoading ? (
                  <LoadingState />
                ) : messages.length === 0 ? (
                  <div className="chat-empty-thread">
                    <ChatCircleDots size={48} weight="duotone" color="var(--brand, #0052cc)" />
                    <h3 className="chat-empty-title">
                      {activeChannel.channelType === "direct"
                        ? `Direct chat with ${activeChannel.name}`
                        : `Welcome to #${activeChannel.name}!`}
                    </h3>
                    <p className="chat-empty-desc">
                      This is the beginning of the conversation. Send a message or react to say hello!
                    </p>
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`chat-message-row ${m.isMine ? "is-mine" : ""}`}
                    >
                      {!m.isMine && (
                        <div className="chat-message-avatar">
                          <Avatar initials={m.senderInitials} size="small" />
                        </div>
                      )}
                      <div className="chat-message-content">
                        <div className="chat-message-header">
                          <span className="chat-message-sender">
                            {m.isMine ? "You" : m.senderName}
                          </span>
                          {!m.isMine && m.senderJobTitle && (
                            <span className="chat-message-role-tag">
                              · {m.senderJobTitle}
                            </span>
                          )}
                          <span className="chat-message-time">
                            {formatTime(m.createdAt)}
                          </span>
                        </div>
                        <div
                          className={`chat-bubble ${
                            m.isMine ? "chat-bubble-mine" : "chat-bubble-theirs"
                          }`}
                        >
                          {m.message}
                        </div>
                      </div>
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Input Bar */}
              <div className="chat-input-bar">
                <div className="chat-quick-emojis">
                  {QUICK_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="chat-emoji-pill"
                      onClick={() => appendEmoji(emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleSendMessage} className="chat-input-form">
                  <textarea
                    className="chat-textarea"
                    placeholder={channelPlaceholder}
                    rows={1}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    onKeyDown={handleKeyDown}
                  />
                  <button
                    type="submit"
                    className="chat-send-btn"
                    disabled={!messageText.trim() || sending}
                    aria-label="Send message"
                  >
                    <PaperPlaneTilt size={20} weight="fill" />
                  </button>
                </form>
              </div>
            </>
          ) : (
            <div className="chat-empty-thread">
              <Users size={48} weight="duotone" color="var(--brand, #0052cc)" />
              <h3 className="chat-empty-title">Select a conversation</h3>
              <p className="chat-empty-desc">
                Choose a channel or teammate from the left sidebar to start chatting.
              </p>
            </div>
          )}
        </main>
      </div>

      {/* New Direct Message Modal */}
      {showNewDm && (
        <DialogPanel
          open={showNewDm}
          onOpenChange={setShowNewDm}
          title="New Direct Message"
        >
          <div className="chat-search-wrap" style={{ padding: "8px 0" }}>
            <MagnifyingGlass size={16} className="chat-search-icon" style={{ left: "10px" }} />
            <input
              type="search"
              className="chat-search-input"
              placeholder="Search colleagues by name, title, department..."
              style={{ paddingLeft: "32px" }}
              value={dmSearch}
              onChange={(e) => setDmSearch(e.target.value)}
              autoFocus
            />
          </div>

          <div className="chat-colleague-list">
            {colleaguesQuery.isLoading ? (
              <LoadingState />
            ) : filteredColleagues.length === 0 ? (
              <p style={{ textAlign: "center", color: "var(--muted)", padding: "20px 0" }}>
                {`No colleagues found matching "${dmSearch}".`}
              </p>
            ) : (
              filteredColleagues.map((col) => (
                <button
                  key={col.id}
                  type="button"
                  className="chat-colleague-item"
                  onClick={() => handleStartDm(col.id)}
                >
                  <Avatar initials={col.initials} size="normal" />
                  <div className="chat-colleague-info">
                    <div className="chat-colleague-name">{col.name}</div>
                    <div className="chat-colleague-sub">
                      {col.jobTitle ?? "Employee"}
                      {col.department ? ` · ${col.department}` : ""}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </DialogPanel>
      )}

      {/* Create Channel Modal */}
      {showNewChannel && (
        <DialogPanel
          open={showNewChannel}
          onOpenChange={setShowNewChannel}
          title="Create a Channel"
        >
          <form onSubmit={handleCreateChannel} style={{ display: "flex", flexDirection: "column", gap: "16px", marginTop: "12px" }}>
            {channelError && (
              <div className="inline-error" role="alert">
                {channelError}
              </div>
            )}

            <Input
              label="Channel Name"
              name="name"
              placeholder="e.g. product-updates, general-discussion"
              isRequired
              autoFocus
            />

            <Select
              label="Channel Type"
              name="channelType"
              defaultSelectedKey="public"
            >
              <Select.Item id="public" label="Public (Everyone in the entity can view and join)" />
              <Select.Item id="department" label="Department (Specific to your department)" />
            </Select>

            <TextArea
              label="Description (Optional)"
              name="description"
              placeholder="What is this channel about?"
              rows={3}
            />

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "8px" }}>
              <Button
                variant="secondary"
                onPress={() => setShowNewChannel(false)}
                isDisabled={creatingChannel}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                isDisabled={creatingChannel}
              >
                {creatingChannel ? "Creating..." : "Create Channel"}
              </Button>
            </div>
          </form>
        </DialogPanel>
      )}
    </div>
  );
}
