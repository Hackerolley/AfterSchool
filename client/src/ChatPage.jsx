import { useEffect, useRef, useState } from "react";
import { CheckCheck, ChevronLeft, MessageCircle, Plus, Search, Send, UserRound } from "lucide-react";
import { io } from "socket.io-client";
import { apiGet, apiPost, SOCKET_URL } from "./api.js";
import PageHeader from "./PageHeader.jsx";

function displayName(user) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "School member";
}

function ChatAvatar({ user, className = "" }) {
  const initials = displayName(user).split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return (
    <span className={`chat-avatar ${className}`}>
      {user?.avatarUrl
        ? <img src={user.avatarUrl} alt="" />
        : initials || <UserRound size={17} />}
    </span>
  );
}

function roleName(role) {
  return role === "admin" ? "School admin" : role === "teacher" ? "Teacher" : "Student";
}

function addMessage(messages, message) {
  return messages.some((item) => item._id === message._id)
    ? messages
    : [...messages, message];
}

export default function ChatPage({ organizationId, userId, onComposerFocusChange }) {
  const [contacts, setContacts] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [conversationSearch, setConversationSearch] = useState("");
  const [showContacts, setShowContacts] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [remoteTyping, setRemoteTyping] = useState(false);
  const [error, setError] = useState("");
  const socketRef = useRef(null);
  const activeConversationRef = useRef(null);
  const messagesEndRef = useRef(null);
  const localTypingRef = useRef(false);
  const localTypingTimerRef = useRef(null);
  const remoteTypingTimerRef = useRef(null);
  const filteredConversations = conversations.filter((conversation) => (
    `${displayName(conversation.participant?.user)} ${conversation.lastMessage?.content || ""}`
      .toLowerCase()
      .includes(conversationSearch.trim().toLowerCase())
  ));

  useEffect(() => () => onComposerFocusChange(false), [onComposerFocusChange]);

  function stopTyping(conversationId = activeConversationRef.current?._id) {
    window.clearTimeout(localTypingTimerRef.current);
    localTypingTimerRef.current = null;
    if (localTypingRef.current && conversationId && socketRef.current?.connected) {
      socketRef.current?.emit("chat:typing", { conversationId, isTyping: false });
    }
    localTypingRef.current = false;
  }

  function markConversationRead(conversationId) {
    const socket = socketRef.current;
    if (!socket?.connected) return;
    socket.emit("chat:read", { conversationId }, (result) => {
      if (!result?.success || String(activeConversationRef.current?._id) !== String(conversationId)) return;
      const readAt = result.data?.readAt || new Date().toISOString();
      setMessages((current) => current.map((message) => (
        String(message.sender?.user?._id) !== String(userId) && !message.readAt
          ? { ...message, readAt }
          : message
      )));
      setConversations((current) => current.map((conversation) => (
        String(conversation._id) === String(conversationId)
          ? { ...conversation, unreadCount: 0 }
          : conversation
      )));
    });
  }

  function updateDraft(value) {
    setDraft(value);
    const conversationId = activeConversationRef.current?._id;
    const socket = socketRef.current;
    if (!conversationId || !socket?.connected) return;
    if (value.trim() && !localTypingRef.current) {
      localTypingRef.current = true;
      socket.emit("chat:typing", { conversationId, isTyping: true });
    }
    window.clearTimeout(localTypingTimerRef.current);
    localTypingTimerRef.current = value.trim()
      ? window.setTimeout(() => stopTyping(conversationId), 1000)
      : null;
    if (!value.trim()) stopTyping(conversationId);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([
      apiGet("/chat/contacts", organizationId),
      apiGet("/chat/conversations", organizationId),
    ])
      .then(([contactsResponse, conversationsResponse]) => {
        if (!active) return;
        setContacts(contactsResponse.data);
        setConversations(conversationsResponse.data);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [organizationId]);

  useEffect(() => {
    setConnected(false);
    const socket = io(SOCKET_URL, {
      withCredentials: true,
      auth: { organizationId },
    });
    socketRef.current = socket;
    socket.on("connect", () => {
      setConnected(true);
      setError((current) => current === "Live chat is unavailable. Check your connection and try again." ? "" : current);
      const current = activeConversationRef.current;
      if (current) {
        socket.emit("chat:join", { conversationId: current._id }, (result) => {
          if (result?.success && String(activeConversationRef.current?._id) === String(current._id)) {
            markConversationRead(current._id);
          }
        });
      }
    });
    socket.on("disconnect", () => {
      stopTyping();
      setConnected(false);
      setRemoteTyping(false);
    });
    socket.on("connect_error", () => {
      setConnected(false);
      setError("Live chat is unavailable. Check your connection and try again.");
    });
    socket.on("chat:message", (message) => {
      if (String(message.conversation) === String(activeConversationRef.current?._id)) {
        setMessages((current) => addMessage(current, message));
        if (String(message.sender?.user?._id) !== String(userId)) {
          markConversationRead(message.conversation);
        }
      }
    });
    socket.on("chat:read", ({ conversationId, readerUserId, readAt }) => {
      if (String(conversationId) !== String(activeConversationRef.current?._id) || String(readerUserId) === String(userId)) return;
      setMessages((current) => current.map((message) => (
        String(message.sender?.user?._id) === String(userId) && !message.readAt
          ? { ...message, readAt }
          : message
      )));
    });
    socket.on("chat:typing", ({ conversationId, senderUserId, isTyping }) => {
      if (String(conversationId) !== String(activeConversationRef.current?._id) || String(senderUserId) === String(userId)) return;
      setRemoteTyping(Boolean(isTyping));
      window.clearTimeout(remoteTypingTimerRef.current);
      if (isTyping) {
        remoteTypingTimerRef.current = window.setTimeout(() => setRemoteTyping(false), 2500);
      }
    });
    socket.on("chat:updated", () => {
      apiGet("/chat/conversations", organizationId)
        .then((response) => setConversations(response.data))
        .catch((requestError) => setError(requestError.message));
    });
    return () => {
      stopTyping(activeConversationRef.current?._id);
      window.clearTimeout(remoteTypingTimerRef.current);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [organizationId, userId]);

  useEffect(() => {
    if (!activeConversation) {
      setMessages([]);
      return undefined;
    }
    let active = true;
    setLoadingMessages(true);
    setError("");
    apiGet(`/chat/conversations/${activeConversation._id}/messages`, organizationId)
      .then((response) => {
        if (active) {
          setMessages((current) => response.data.reduce(addMessage, current));
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });
    const socket = socketRef.current;
    if (socket?.connected) {
      socket.emit("chat:join", { conversationId: activeConversation._id }, (result) => {
        if (!result?.success && active) {
          setError(result?.message || "Unable to join this conversation.");
          return;
        }
        if (active && String(activeConversationRef.current?._id) === String(activeConversation._id)) {
          markConversationRead(activeConversation._id);
        }
      });
    }
    return () => {
      active = false;
      stopTyping(activeConversation._id);
      setRemoteTyping(false);
      window.clearTimeout(remoteTypingTimerRef.current);
    };
  }, [activeConversation, organizationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  function selectConversation(conversation) {
    activeConversationRef.current = conversation;
    setMessages([]);
    setActiveConversation(conversation);
    setShowContacts(false);
    setRemoteTyping(false);
  }

  function showConversationList() {
    stopTyping(activeConversationRef.current?._id);
    activeConversationRef.current = null;
    setActiveConversation(null);
    setMessages([]);
    setRemoteTyping(false);
  }

  async function startConversation(contact) {
    setError("");
    try {
      const response = await apiPost("/chat/conversations", {
        participantMembershipId: contact.membershipId,
      }, organizationId);
      const conversation = response.data;
      setConversations((current) => [
        conversation,
        ...current.filter((item) => item._id !== conversation._id),
      ]);
      selectConversation(conversation);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const content = draft.trim();
    const socket = socketRef.current;
    if (!content || !activeConversation || sending) return;
    if (!socket?.connected) {
      setError("You’re offline. Reconnect before sending a message.");
      return;
    }
    stopTyping(activeConversation._id);
    setSending(true);
    setError("");
    socket.timeout(10_000).emit("chat:message", {
      conversationId: activeConversation._id,
      content,
    }, (timeoutError, result) => {
      setSending(false);
      if (timeoutError) {
        setError("The connection was interrupted before your message was confirmed.");
        return;
      }
      if (!result?.success) {
        setError(result?.message || "Your message could not be sent.");
        return;
      }
      setMessages((current) => addMessage(current, result.data));
      setDraft("");
    });
  }

  return (
    <section className={`chat-page ${activeConversation ? "chat-page-active" : ""}`}>
      <PageHeader
        className="chat-page-heading"
        variant="hero"
        eyebrow="STAY IN TOUCH"
        title="Messages"
        description="Talk with your school community in real time."
        action={<button className="button button-primary" type="button" onClick={() => setShowContacts((open) => !open)}>
          <Plus size={16} />Start chat
        </button>}
      />
      <div className={`chat-shell ${activeConversation ? "has-active-conversation" : ""}`}>
        <aside className="chat-sidebar" aria-label="Conversations and contacts">
          {showContacts && (
            <section className="chat-contact-picker">
              <h3>Start a chat</h3>
              {contacts.length === 0
                ? <p className="chat-empty-copy">No chat contacts are available yet.</p>
                : contacts.map((contact) => (
                  <button
                    className="chat-contact-row"
                    key={contact.membershipId}
                    type="button"
                    onClick={() => startConversation(contact)}
                  >
                    <ChatAvatar user={contact.user} />
                    <span><strong>{displayName(contact.user)}</strong><small>{roleName(contact.role)}</small></span>
                  </button>
                ))}
            </section>
          )}
          <div className="chat-list-heading">
            <h3>Recent conversations</h3>
            <span className={`chat-connection ${connected ? "is-connected" : ""}`}>
              {connected ? "Live" : "Reconnecting"}
            </span>
          </div>
          <label className="chat-search-control">
            <Search size={16} aria-hidden="true" />
            <input
              aria-label="Search conversations"
              placeholder="Search conversations"
              value={conversationSearch}
              onChange={(event) => setConversationSearch(event.target.value)}
            />
          </label>
          {loading ? <p className="chat-empty-copy">Loading conversations…</p>
            : conversations.length === 0 ? (
              <div className="chat-list-empty">
                <MessageCircle size={23} />
                <p>No conversations yet.</p>
                <small>Start a chat with someone in your school community.</small>
                <button className="button button-primary button-small" type="button" onClick={() => setShowContacts(true)}>
                  <Plus size={15} />Start a chat
                </button>
              </div>
            ) : filteredConversations.length === 0 ? (
              <p className="chat-empty-copy">{conversationSearch.trim() ? "No conversations match your search." : "No conversations yet."}</p>
            ) : filteredConversations.map((conversation) => (
              <button
                className={`chat-conversation-row ${activeConversation?._id === conversation._id ? "is-selected" : ""}`}
                key={conversation._id}
                type="button"
                onClick={() => selectConversation(conversation)}
                aria-current={activeConversation?._id === conversation._id ? "true" : undefined}
              >
                <ChatAvatar user={conversation.participant?.user} />
                <span className="chat-conversation-copy">
                  <strong>{displayName(conversation.participant?.user)}</strong>
                  <small>{conversation.lastMessage?.content || roleName(conversation.participant?.role)}</small>
                </span>
                <span className="chat-conversation-meta">
                  {conversation.lastMessage?.createdAt && (
                    <time>{new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(conversation.lastMessage.createdAt))}</time>
                  )}
                  {conversation.unreadCount > 0 && <span className="chat-unread-badge" aria-label={`${conversation.unreadCount} unread messages`}>{conversation.unreadCount > 9 ? "9+" : conversation.unreadCount}</span>}
                </span>
              </button>
            ))}
        </aside>
        <section className="chat-thread" aria-label="Chat messages">
          {activeConversation ? (
            <>
              <header className="chat-thread-header">
                <button className="chat-mobile-back" type="button" onClick={showConversationList} aria-label="Back to conversations">
                  <ChevronLeft size={22} />
                </button>
                <ChatAvatar user={activeConversation.participant?.user} className="chat-thread-avatar" />
                <span className="chat-thread-person">
                  <strong>{displayName(activeConversation.participant?.user)}</strong>
                  <small>{remoteTyping ? "Typing…" : roleName(activeConversation.participant?.role)}</small>
                </span>
                <span className={`chat-thread-connection ${connected ? "is-connected" : ""}`} aria-label={connected ? "Live connection" : "Reconnecting"}>
                  <i />{connected ? "Live" : "Reconnecting"}
                </span>
              </header>
              <div className="chat-messages" aria-live="polite">
                {loadingMessages ? <p className="chat-empty-copy">Loading messages…</p>
                  : messages.length === 0 ? (
                    <div className="chat-thread-empty">
                      <span className="chat-empty-icon"><MessageCircle size={22} /></span>
                      <strong>Say hello</strong>
                      <p>Your messages with {displayName(activeConversation.participant?.user)} will appear here.</p>
                    </div>
                  ) : messages.map((message) => {
                    const ownMessage = String(message.sender?.user?._id) === String(userId);
                    return (
                      <article className={`chat-message ${ownMessage ? "is-own-message" : ""}`} key={message._id}>
                        <p>{message.content}</p>
                        <div className="chat-message-meta">
                          <time>{new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(message.createdAt))}</time>
                          {ownMessage && <span className={`chat-message-receipt ${message.readAt ? "is-read" : ""}`} title={message.readAt ? "Read" : "Sent"} aria-label={message.readAt ? "Read" : "Sent"}><CheckCheck size={14} /></span>}
                        </div>
                      </article>
                    );
                  })}
                {remoteTyping && <div className="chat-typing-indicator" role="status" aria-label={`${displayName(activeConversation.participant?.user)} is typing`}>
                  <span><i /><i /><i /></span><small>Typing</small>
                </div>}
                <div ref={messagesEndRef} />
              </div>
              <form
                className="chat-composer"
                onSubmit={sendMessage}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) onComposerFocusChange(false);
                }}
              >
                <textarea
                  aria-label="Write a message"
                  placeholder="Write a message…"
                  maxLength={2000}
                  rows={1}
                  value={draft}
                  onFocus={() => onComposerFocusChange(true)}
                  onChange={(event) => updateDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form.requestSubmit();
                    }
                  }}
                />
                <button className="button button-primary" type="submit" disabled={!draft.trim() || sending || !connected} aria-label="Send message">
                  <Send size={16} /><span>Send</span>
                </button>
              </form>
            </>
          ) : (
            <div className="chat-thread-empty chat-thread-placeholder">
              <span className="chat-empty-icon"><MessageCircle size={23} /></span>
              <strong>Start a conversation</strong>
              <p>Choose a person from your school community and send the first message.</p>
              <button className="button button-primary button-small" type="button" onClick={() => setShowContacts(true)}>
                <Plus size={15} />Start chat
              </button>
            </div>
          )}
        </section>
      </div>
      {error && <div className="error-banner chat-error" role="alert">{error}<button className="button button-small" type="button" onClick={() => setError("")}>Dismiss</button></div>}
    </section>
  );
}
