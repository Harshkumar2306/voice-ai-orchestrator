"""Owner-only workspaces until explicit membership and invitation flows exist."""
from bson import ObjectId
from fastapi import Depends, HTTPException

from auth import decode_access_token
from database import db


def object_id(value: str, label: str = "ID") -> ObjectId:
    if not isinstance(value, str) or not ObjectId.is_valid(value):
        raise HTTPException(400, f"Invalid {label}")
    return ObjectId(value)


async def current_user(token: dict = Depends(decode_access_token)) -> dict:
    user = await db.users.find_one(
        {"_id": object_id(token["id"]), "email": token["sub"]}, {"password_hash": 0}
    )
    if not user or token.get("version") != user.get("session_version", 0):
        raise HTTPException(401, "Sign in again")
    return {**user, "id": str(user["_id"])}


async def provider_user(user: dict = Depends(current_user)) -> dict:
    if user.get("provider_access") is not True:
        raise HTTPException(403, "Provider usage has not been enabled for this account")
    return user


async def owned_company(company_id: str, user: dict = Depends(current_user)) -> dict:
    company = await db.companies.find_one(
        {"_id": object_id(company_id, "company ID"), "owner_id": user["id"]}
    )
    if not company:
        raise HTTPException(404, "Workspace not found")
    return company


async def owned_customer(customer_id: str, user: dict = Depends(current_user)) -> dict:
    customer = await db.customers.find_one({"_id": object_id(customer_id, "customer ID")})
    if not customer:
        raise HTTPException(404, "Customer not found")
    await owned_company(customer["company_id"], user)
    return customer
