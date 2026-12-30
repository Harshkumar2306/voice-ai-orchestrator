import os
import re
import httpx
from dotenv import load_dotenv

load_dotenv()

VAPI_API_KEY = os.getenv("VAPI_API_KEY")
VAPI_PHONE_NUMBER_ID = os.getenv("VAPI_PHONE_NUMBER_ID")
PUBLIC_URL = (os.getenv("PUBLIC_URL") or "http://localhost:8000").rstrip("/")


def normalize_phone(phone: str) -> str:
    """Strip visual formatting while preserving leading '+' E.164 prefix."""
    cleaned = re.sub(r"[\s\-().]", "", (phone or "").strip())
    if not re.fullmatch(r"\+[1-9][0-9]{6,14}", cleaned):
        raise ValueError("Use an international number beginning with + and a country code")
    return cleaned


async def trigger_outbound_call(customer: dict, company: dict) -> dict:
    """
    Trigger an outbound call using the Vapi.ai API with tenant dynamic prompting.
    """
    if not VAPI_API_KEY or VAPI_API_KEY.startswith("your_"):
        raise ValueError("VAPI_API_KEY is not configured.")
    if not VAPI_PHONE_NUMBER_ID or VAPI_PHONE_NUMBER_ID.startswith("your_"):
        raise ValueError("VAPI_PHONE_NUMBER_ID is not configured.")

    phone_number = normalize_phone(customer.get("phone_number", ""))
    credential = os.getenv("VAPI_CREDENTIAL_ID")
    if not credential or len(os.getenv("VAPI_WEBHOOK_TOKEN", "")) < 32 or not PUBLIC_URL.startswith("https://"):
        raise ValueError("Configure HTTPS and Vapi callback credentials before dialing")

    url = "https://api.vapi.ai/call"
    headers = {
        "Authorization": f"Bearer {VAPI_API_KEY}",
        "Content-Type": "application/json",
    }

    system_prompt = (
        f"You are an AI assistant calling on behalf of {company['name']}.\n"
        f"You are speaking with {customer['name']}.\n"
        f"{company['instructions']}\n"
        "Your goal is to qualify the lead and collect information. Keep the conversation concise and natural."
    )

    payload = {
        "phoneNumberId": VAPI_PHONE_NUMBER_ID,
        "customer": {
            "number": phone_number,
            "name": customer["name"],
        },
        "assistant": {
            "model": {
                "provider": "openai",
                "model": "gpt-3.5-turbo",
                "messages": [
                    {
                        "role": "system",
                        "content": system_prompt,
                    }
                ],
            },
            "voice": {
                "provider": "11labs",
                "voiceId": "bIHbv24MWmeRgasZH58o",
            },
            "firstMessage": f"Hello {customer['name']}, I’m an AI assistant calling from {company['name']}. How are you today?",
            "server": {"url": f"{PUBLIC_URL}/api/webhooks/vapi", "credentialId": credential},
            "serverMessages": ["end-of-call-report", "status-update"],
            "metadata": {
                "attempt_id": customer["attempt_id"],
                "customer_id": str(customer["_id"]),
                "company_id": str(company["_id"]),
            },
        },
    }

    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.post(url, headers=headers, json=payload)
        response.raise_for_status()
        return response.json()
