"""Optional manual smoke check. Importing the module never queries a database."""
import asyncio


async def check_pending():
    from database import db, client

    try:
        customer = await db.customers.find_one({"status": "PENDING"}, {"_id": 1})
        print("Pending contact found" if customer else "No pending contacts")
    finally:
        client.close()


if __name__ == "__main__":
    asyncio.run(check_pending())
