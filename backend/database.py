import os
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv

load_dotenv()

MONGODB_URI = os.getenv("MONGODB_URI", "mongodb://localhost:27017")
DB_NAME = os.getenv("DB_NAME", "krid_ai_db")

if os.getenv("USE_MOCK_DB") == "1":
    print("Using in-memory MongoDB for local testing...")
    from mongomock_motor import AsyncMongoMockClient
    client = AsyncMongoMockClient()
else:
    client = AsyncIOMotorClient(
        MONGODB_URI,
        serverSelectionTimeoutMS=10000,
        connectTimeoutMS=10000,
        retryWrites=True,
    )

db = client[DB_NAME]


async def ensure_indexes():
    """Create non-blocking query indexes for fast tenant & webhook lookups."""
    # Fail startup if uniqueness cannot be enforced. Prepare legacy data first.
    await db.companies.create_index("owner_id")
    await db.customers.create_index([("company_id", 1), ("status", 1)])
    await db.customers.create_index([("company_id", 1), ("phone_number", 1)], unique=True)
    await db.customers.create_index([("status", 1), ("claimed_at", 1)])
    await db.attempts.create_index("customer_id")
    await db.call_logs.create_index([("customer_id", 1), ("_id", -1)])
    await db.call_logs.create_index("vapi_call_id", unique=True)
    await db.users.create_index("email", unique=True)
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
