import { useEffect, useRef, useState } from "react";
import { MessageCircle, Plus, Send, UserRound } from "lucide-react";
import { io } from "socket.io-client";
import { apiGet, apiPost, SOCKET_URL } from "./api.js";

function displayName(user) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "School member";
}

function roleName(role) {
  return role === "admin" ? "School admin" : role === "teacher" ? "Teacher" : "Student";
}

function addMessage(messages, message) {
  return messages.some((item) => item._id === message._id)
    ? messages
    : [...messages, message];
}

export default function ChatPage({ organizationId, userId }) {
  const [contacts, setContacts] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [activeConversation, setActiveConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [showContacts, setShowContacts] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const socketRef = useRef(null);
  const activeConversationRef = useRef(null);
  const messagesEndRef = useRef(null);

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
      const current = activeConversationRef.current;
      if (current) socket.emit("chat:join", { conversationId: current._id });
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => {
      setConnected(false);
      setError("Live chat is unavailable. Check your connection and try again.");
    });
    socket.on("chat:message", (message) => {
      if (String(message.conversation) === String(activeConversationRef.current?._id)) {
        setMessages((current) => addMessage(current, message));
      }
    });
    socket.on("chat:updated", () => {
      apiGet("/chat/conversations", organizationId)
        .then((response) => setConversations(response.data))
        .catch((requestError) => setError(requestError.message));
    });
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [organizationId]);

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
        if (!result?.success && active) setError(result?.message || "Unable to join this conversation.");
      });
    }
    return () => { active = false; };
  }, [activeConversation, organizationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  function selectConversation(conversation) {
    activeConversationRef.current = conversation;
    setMessages([]);
    setActiveConversation(conversation);
    setShowContacts(false);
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
    <section className="chat-page">
      <header className="page-heading chat-page-heading">
        <div>
          <p className="eyebrow">STAY IN TOUCH</p>
          <h2>Messages</h2>
          <p className="muted">Talk with your school community in real time.</p>
        </div>
        <button className="button button-primary" type="button" onClick={() => setShowContacts((open) => !open)}>
          <Plus size={16} />New conversation
        </button>
      </header>
      <div className="chat-shell">
        <aside className="chat-sidebar" aria-label="Conversations and contacts">
          {showContacts && (
            <section className="chat-contact-picker">
              <h3>Start a conversation</h3>
              {contacts.length === 0
                ? <p className="chat-empty-copy">No chat contacts are available yet.</p>
                : contacts.map((contact) => (
                  <button
                    className="chat-contact-row"
                    key={contact.membershipId}
                    type="button"
                    onClick={() => startConversation(contact)}
                  >
                    <span className="chat-avatar"><UserRound size={17} /></span>
                    <span><strong>{displayName(contact.user)}</strong><small>{roleName(contact.role)}</small></span>
                  </button>
                ))}
            </section>
          )}
          <div className="chat-list-heading">
            <h3>Recent conversations</h3>
            <span className={`chat-connection ${connected ? "is-connected" : ""}`}>
              {connected ? "Live" : "Offline"}
            </span>
          </div>
          {loading ? <p className="chat-empty-copy">Loading conversations…</p>
            : conversations.length === 0 ? (
              <div className="chat-list-empty">
                <MessageCircle size={23} />
                <p>No conversations yet.</p>
                <small>Start a chat with an available school contact.</small>
              </div>
            ) : conversations.map((conversation) => (
              <button
                className={`chat-conversation-row ${activeConversation?._id === conversation._id ? "is-selected" : ""}`}
                key={conversation._id}
                type="button"
                onClick={() => selectConversation(conversation)}
              >
                <span className="chat-avatar"><UserRound size={17} /></span>
                <span className="chat-conversation-copy">
                  <strong>{displayName(conversation.participant?.user)}</strong>
                  <small>{conversation.lastMessage?.content || roleName(conversation.participant?.role)}</small>
                </span>
                {conversation.lastMessage?.createdAt && (
                  <time>{new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(conversation.lastMessage.createdAt))}</time>
                )}
              </button>
            ))}
        </aside>
        <section className="chat-thread" aria-label="Chat messages">
          {activeConversation ? (
            <>
              <header className="chat-thread-header">
                <span className="chat-avatar"><UserRound size={18} /></span>
                <span><strong>{displayName(activeConversation.participant?.user)}</strong><small>{roleName(activeConversation.participant?.role)}</small></span>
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
                        <time>{new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(message.createdAt))}</time>
                      </article>
                    );
                  })}
                <div ref={messagesEndRef} />
              </div>
              <form className="chat-composer" onSubmit={sendMessage}>
                <textarea
                  aria-label="Write a message"
                  placeholder="Write a message…"
                  maxLength={2000}
                  rows={1}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form.requestSubmit();
                    }
                  }}
                />
                <button className="button button-primary" type="submit" disabled={!draft.trim() || sending || !connected} aria-label="Send message">
                  <Send size={16} />Send
                </button>
              </form>
            </>
          ) : (
            <div className="chat-thread-empty chat-thread-placeholder">
              <span className="chat-empty-icon"><MessageCircle size={23} /></span>
              <strong>Your school conversations</strong>
              <p>Choose a conversation or start a new one to send a message.</p>
            </div>
          )}
        </section>
      </div>
      {error && <div className="error-banner chat-error" role="alert">{error}<button className="button button-small" type="button" onClick={() => setError("")}>Dismiss</button></div>}
    </section>
  );
}
