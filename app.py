
import os
import sqlite3
import uuid

from flask import (
    Flask, render_template, request,
    Response, jsonify, stream_with_context
)
from dotenv import load_dotenv
from google import genai

load_dotenv()

app = Flask(__name__)

api_key = os.getenv("GEMINI_API_KEY")
print("Gemini API key loaded:", bool(api_key))

client = genai.Client(api_key=api_key) if api_key else None

# Keep the model ID you are currently testing.
MODEL_NAME = "gemini-3.5-flash-lite"

DATABASE = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    "chat_history.db"
)


# Connect to SQLite
def get_db():
    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


# Create database tables
def init_db():
    connection = get_db()

    connection.execute("""
        CREATE TABLE IF NOT EXISTS chats (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)

    connection.execute("""
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chat_id TEXT NOT NULL,
            sender TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (chat_id) REFERENCES chats(id)
                ON DELETE CASCADE
        )
    """)

    connection.commit()
    connection.close()


init_db()


@app.route("/")
def home():
    return render_template("index.html")


# Get all conversations
@app.route("/api/chats", methods=["GET"])
def get_chats():
    connection = get_db()

    chats = connection.execute("""
        SELECT
            chats.id,
            chats.title,
            chats.created_at,
            (
                SELECT content
                FROM messages
                WHERE messages.chat_id = chats.id
                ORDER BY messages.id DESC
                LIMIT 1
            ) AS last_message
        FROM chats
        ORDER BY chats.created_at DESC
    """).fetchall()

    connection.close()

    return jsonify([dict(chat) for chat in chats])


# Get messages from a conversation
@app.route("/api/chats/<chat_id>", methods=["GET"])
def get_chat_messages(chat_id):
    connection = get_db()

    chat = connection.execute(
        "SELECT * FROM chats WHERE id = ?",
        (chat_id,)
    ).fetchone()

    if not chat:
        connection.close()
        return jsonify({"error": "Chat not found"}), 404

    messages = connection.execute("""
        SELECT sender, content, created_at
        FROM messages
        WHERE chat_id = ?
        ORDER BY id ASC
    """, (chat_id,)).fetchall()

    connection.close()

    return jsonify({
        "chat": dict(chat),
        "messages": [dict(message) for message in messages]
    })


# Delete a conversation
@app.route("/api/chats/<chat_id>", methods=["DELETE"])
def delete_chat(chat_id):
    connection = get_db()

    connection.execute(
        "DELETE FROM chats WHERE id = ?",
        (chat_id,)
    )

    connection.commit()
    connection.close()

    return jsonify({"success": True})


# Send a message and stream the Gemini response
@app.route("/chat", methods=["POST"])
def chat():
    if not client:
        return Response(
            "Gemini API key is missing. Check your .env file.",
            status=500,
            mimetype="text/plain"
        )

    data = request.get_json(silent=True) or {}

    message = data.get("message", "").strip()
    chat_id = data.get("chat_id") or str(uuid.uuid4())

    if not message:
        return Response(
            "Please enter a message.",
            status=400,
            mimetype="text/plain"
        )

    connection = get_db()

    existing_chat = connection.execute(
        "SELECT id FROM chats WHERE id = ?",
        (chat_id,)
    ).fetchone()

    if not existing_chat:
        title = message[:40]

        connection.execute(
            "INSERT INTO chats (id, title) VALUES (?, ?)",
            (chat_id, title)
        )

    # Retrieve earlier messages for Gemini's conversation context
    previous_messages = connection.execute("""
        SELECT sender, content
        FROM messages
        WHERE chat_id = ?
        ORDER BY id ASC
    """, (chat_id,)).fetchall()

    contents = []

    for old_message in previous_messages:
        contents.append({
            "role": "user" if old_message["sender"] == "user" else "model",
            "parts": [{"text": old_message["content"]}]
        })

    contents.append({
        "role": "user",
        "parts": [{"text": message}]
    })

    # Save the new user message
    connection.execute("""
        INSERT INTO messages (chat_id, sender, content)
        VALUES (?, 'user', ?)
    """, (chat_id, message))

    connection.commit()
    connection.close()

    def generate():
        reply = ""

        try:
            for chunk in client.models.generate_content_stream(
                model=MODEL_NAME,
                contents=contents
            ):
                if chunk.text:
                    reply += chunk.text
                    yield chunk.text

            # Save only a successfully generated response
            if reply.strip():
                connection = get_db()

                connection.execute("""
                    INSERT INTO messages (chat_id, sender, content)
                    VALUES (?, 'assistant', ?)
                """, (chat_id, reply))

                connection.commit()
                connection.close()

        except Exception as error:
            print("Gemini API error:", repr(error))
            yield (
                "\n\nSorry, Gemini is temporarily unavailable. "
                "Please try again."
            )

    response = Response(
        stream_with_context(generate()),
        mimetype="text/plain"
    )

    response.headers["X-Conversation-ID"] = chat_id

    return response


if __name__ == "__main__":
    app.run(debug=True, threaded=True)
