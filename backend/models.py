from enum import Enum
from typing import Annotated, Optional
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field
from bson import ObjectId


def validated_id(value):
    if not ObjectId.is_valid(value):
        raise ValueError("Invalid object ID")
    return str(ObjectId(value))


PyObjectId = Annotated[str, BeforeValidator(validated_id)]


class MongoDocument(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    id: Optional[PyObjectId] = Field(alias="_id", default=None)


class LeadStatus(str, Enum):
    PENDING = "PENDING"
    CALL_INITIATED = "CALL_INITIATED"
    QUALIFIED = "QUALIFIED"
    NOT_INTERESTED = "NOT_INTERESTED"
    FAILED = "FAILED"
    NEEDS_REVIEW = "NEEDS_REVIEW"

class Company(MongoDocument):
    name: str
    instructions: str


class Customer(MongoDocument):
    company_id: str
    name: str
    phone_number: str
    status: LeadStatus = LeadStatus.PENDING


class CustomerCreate(BaseModel):
    company_id: str
    name: str
    email: Optional[str] = None
    phone_number: str

class CallLog(MongoDocument):
    customer_id: str
    vapi_call_id: str
    transcript: str
    summary: Optional[str] = None
    outcome: str


class UserSettings(BaseModel):
    email_alerts: bool = False
    auto_polling: bool = True
    dark_mode: bool = False

class User(MongoDocument):
    full_name: str
    email: str
    password_hash: str
    role: str = "Admin"
    settings: UserSettings = Field(default_factory=UserSettings)


class Notification(MongoDocument):
    user_id: str
    title: str
    message: str
    type: str = "info"  # info, success, warning, error
    is_read: bool = False
    created_at: str
