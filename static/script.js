
const chatForm = document.getElementById("chatForm");
const messageInput = document.getElementById("messageInput");
const sendBtn = document.getElementById("sendBtn");

const welcomeScreen = document.getElementById("welcomeScreen");
const chatArea = document.getElementById("chatArea");
const messages = document.getElementById("messages");

const newChatBtn = document.getElementById("newChatBtn");
const chatHistory = document.getElementById("chatHistory");

let currentChatId = null;


// Display conversation screen
function showChat() {
    welcomeScreen.classList.add("hidden");
    chatArea.classList.remove("hidden");
}


// Display welcome screen
function showWelcome() {
    chatArea.classList.add("hidden");
    welcomeScreen.classList.remove("hidden");
}


// Add message to the screen
function addMessage(text, sender) {
    const message = document.createElement("div");
    message.className = `message ${sender}`;

    if (sender === "assistant") {
        const avatar = document.createElement("div");
        avatar.className = "message-avatar";
        avatar.textContent = "∞";
        message.appendChild(avatar);
    }

    const content = document.createElement("div");
    content.className = "message-content";
    content.textContent = text;

    message.appendChild(content);
    messages.appendChild(message);

    chatArea.scrollTop = chatArea.scrollHeight;

    return content;
}


// Load conversations into sidebar
async function loadChatHistory() {
    try {
        const response = await fetch("/api/chats");

        if (!response.ok) {
            throw new Error("Could not load conversations.");
        }

        const chats = await response.json();

        chatHistory.innerHTML = "";

        if (chats.length === 0) {
            const empty = document.createElement("p");
            empty.className = "history-empty";
            empty.textContent = "No conversations yet.";
            chatHistory.appendChild(empty);
            return;
        }

        chats.forEach(chat => {
            const item = document.createElement("div");
            item.className = "history-item";

            if (chat.id === currentChatId) {
                item.classList.add("active");
            }

            const title = document.createElement("span");
            title.className = "history-title";
            title.textContent = chat.title;

            const deleteButton = document.createElement("button");
            deleteButton.className = "delete-chat-btn";
            deleteButton.textContent = "×";
            deleteButton.title = "Delete conversation";

            item.appendChild(title);
            item.appendChild(deleteButton);

            item.addEventListener("click", () => {
                openChat(chat.id);
            });

            deleteButton.addEventListener("click", event => {
                event.stopPropagation();
                deleteChat(chat.id);
            });

            chatHistory.appendChild(item);
        });

    } catch (error) {
        console.error("History error:", error);
        chatHistory.textContent = "Unable to load history.";
    }
}


// Open previous conversation
async function openChat(chatId) {
    if (sendBtn.disabled) return;

    try {
        const response = await fetch(`/api/chats/${chatId}`);

        if (!response.ok) {
            throw new Error("Could not open conversation.");
        }

        const data = await response.json();

        currentChatId = chatId;

        messages.innerHTML = "";
        showChat();

        data.messages.forEach(msg => {
            addMessage(msg.content, msg.sender);
        });

        await loadChatHistory();

        messageInput.focus();

    } catch (error) {
        alert(error.message);
    }
}


// Delete conversation
async function deleteChat(chatId) {
    const confirmed = confirm(
        "Are you sure you want to delete this conversation?"
    );

    if (!confirmed) return;

    try {
        const response = await fetch(`/api/chats/${chatId}`, {
            method: "DELETE"
        });

        if (!response.ok) {
            throw new Error("Could not delete conversation.");
        }

        if (currentChatId === chatId) {
            currentChatId = null;
            messages.innerHTML = "";
            showWelcome();
        }

        await loadChatHistory();

    } catch (error) {
        alert(error.message);
    }
}


// Send message to Gemini
async function sendMessage(message) {
    if (!message.trim() || sendBtn.disabled) return;

    showChat();

    addMessage(message, "user");

    messageInput.value = "";
    messageInput.style.height = "auto";

    sendBtn.disabled = true;

    const responseBox = addMessage("", "assistant");

    try {
        const response = await fetch("/chat", {
            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({
                message: message,
                chat_id: currentChatId
            })
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText);
        }

        // Receive conversation ID from Flask
        const returnedChatId =
            response.headers.get("X-Conversation-ID");

        if (returnedChatId) {
            currentChatId = returnedChatId;
        }

        if (!response.body) {
            throw new Error("Streaming is not supported.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();

        while (true) {
            const { value, done } = await reader.read();

            if (done) break;

            const chunk = decoder.decode(
                value,
                { stream: true }
            );

            responseBox.textContent += chunk;

            chatArea.scrollTop = chatArea.scrollHeight;
        }

        responseBox.textContent += decoder.decode();

        if (!responseBox.textContent.trim()) {
            responseBox.textContent = "No response received.";
        }

    } catch (error) {
        responseBox.textContent =
            error.message || "Unable to connect. Please try again.";

    } finally {
        sendBtn.disabled = false;

        await loadChatHistory();

        messageInput.focus();
        chatArea.scrollTop = chatArea.scrollHeight;
    }
}


// Send message using form
chatForm.addEventListener("submit", event => {
    event.preventDefault();

    const message = messageInput.value.trim();

    if (message) {
        sendMessage(message);
    }
});


// Automatically resize textarea
messageInput.addEventListener("input", function() {
    this.style.height = "auto";
    this.style.height = Math.min(this.scrollHeight, 130) + "px";
});


// Enter to send, Shift + Enter for new line
messageInput.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        chatForm.requestSubmit();
    }
});


// Suggestion cards
document.querySelectorAll(".suggestion-card").forEach(card => {
    card.addEventListener("click", () => {
        sendMessage(card.dataset.prompt);
    });
});


// Start a new conversation
newChatBtn.addEventListener("click", () => {
    if (sendBtn.disabled) return;

    currentChatId = null;

    messages.innerHTML = "";

    showWelcome();

    messageInput.value = "";
    messageInput.style.height = "auto";
    messageInput.focus();

    loadChatHistory();
});


// Load history when page opens
loadChatHistory();
