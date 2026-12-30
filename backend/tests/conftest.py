import os
import secrets

# Set configuration before importing the app. Never use a developer's provider keys or DB.
os.environ.update(USE_MOCK_DB="1", JWT_SECRET=secrets.token_hex(32),
                  VAPI_WEBHOOK_TOKEN=secrets.token_hex(32), GROQ_API_KEY="", OPENAI_API_KEY="",
                  VAPI_API_KEY="", VAPI_PHONE_NUMBER_ID="")
