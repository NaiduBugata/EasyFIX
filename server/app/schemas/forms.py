import re
from pydantic import BaseModel, BeforeValidator, Field, field_validator, model_validator
from typing import Annotated, Literal

_USERNAME_RE = re.compile(r'^[A-Za-z][A-Za-z0-9_.-]{2,39}$')
_EMAIL_RE = re.compile(r'^[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$')
_PHONE_RE = re.compile(r'^[0-9]{10}$')


def mobile(value):
    """Every mobile number is text of exactly ten digits, without a country code."""
    if not isinstance(value, str) or not re.fullmatch(r'[0-9]{10}', value):
        raise ValueError('Please enter a valid 10-digit mobile number.')
    return value


Phone = Annotated[str, BeforeValidator(mobile)]
OptionalPhone = Annotated[str, BeforeValidator(lambda value: value if value == '' else mobile(value))]


class Login(BaseModel):
    portal: Literal['super-admin', 'admin', 'agent', 'worker', 'customer']
    username: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=128)

    @model_validator(mode='before')
    @classmethod
    def accept_email_or_identifier(cls, data):
        if isinstance(data, dict) and not data.get('username'):
            for alias in ('email', 'identifier', 'phone'):
                if data.get(alias):
                    data = {**data, 'username': data[alias]}
                    break
        return data

    @field_validator('username')
    @classmethod
    def validate_identifier(cls, value: str) -> str:
        cleaned = value.strip()
        if _USERNAME_RE.match(cleaned) or _EMAIL_RE.match(cleaned) or _PHONE_RE.match(cleaned):
            return cleaned
        raise ValueError('Enter a valid username, email address, or 10-digit phone number.')


class Activation(BaseModel):
    token:str=Field(min_length=32,max_length=128)
    password:str=Field(min_length=12,max_length=128)
class PasswordChange(BaseModel):
    current:str=Field(min_length=1,max_length=128)
    password:str=Field(min_length=12,max_length=128)
class Account(BaseModel):
    username:str=Field(pattern=r'^[A-Za-z][A-Za-z0-9_.-]{2,39}$')
    email:str=Field(default='',max_length=254,pattern=r"^$|^[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")
    city:str=Field(default='',max_length=100)
    pinCode:str=Field(default='',pattern=r'^$|^[1-9][0-9]{5}$')
    state:str=Field(default='',max_length=80)
    district:str=Field(default='',max_length=80)
    phone:OptionalPhone=''
    password:str=Field(default='',max_length=128)
    confirmPassword:str=Field(default='',max_length=128)
    experience:str=Field(default="",max_length=300)
    qualifications:str=Field(default='',max_length=300)
    address:str=Field(default="",max_length=300)
    areas:list[str]=Field(default_factory=list,max_length=200)
    preferredAreas:list[str]=Field(default_factory=list,max_length=30)
    additionalServices:list[str]=Field(default_factory=list,max_length=12)
    name:str=Field(min_length=2,max_length=80)
    role:str=Field(default='',max_length=20)  # decided by the route; a different value is refused
    area:str=''
    service:str=''
    document:str=Field(default='',max_length=1500000)
    addressProof:str=Field(default='',max_length=3200000)
    addressProofType:str=Field(default='Driving Licence',max_length=60)
    panCard:str=Field(default='',max_length=3200000)
    aadhaarFront:str=Field(default='',max_length=3200000)
    aadhaarBack:str=Field(default='',max_length=3200000)
    altIdentity:str=Field(default='',max_length=3200000)
    altIdentityType:str=Field(default='',max_length=60)
    aadhaarAlternative:bool=False
    liveSelfie:str=Field(default='',max_length=3200000)
    selfieCaptureMode:str=Field(default='',max_length=40)
    panNumber:str=Field(default='',max_length=20)
    aadhaarNumber:str=Field(default='',max_length=20)
    consentAccepted:bool=False
    certificates:list[str]=Field(default_factory=list,max_length=10)
    profilePhoto:str=Field(default='',max_length=3200000)
    lng:float|None=Field(default=None,ge=-180,le=180,allow_inf_nan=False)
    lat:float|None=Field(default=None,ge=-90,le=90,allow_inf_nan=False)

    @model_validator(mode='after')
    def validate_coords(self):
        if (self.lng is None) != (self.lat is None):
            raise ValueError('Both latitude and longitude are required when setting coordinates.')
        return self

    def point(self):
        return dict(type='Point',coordinates=[self.lng,self.lat]) if self.lng is not None and self.lat is not None else None
class ProfileUpdate(BaseModel):
    phone:OptionalPhone=''
    email:str=Field(default='',max_length=254,pattern=r"^$|^[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")
    address:str=Field(default='',max_length=300)
    experience:str=Field(default='',max_length=300)
    city:str=Field(default='',max_length=100)
class Position(BaseModel):
    lng:float=Field(ge=-180,le=180,allow_inf_nan=False)
    lat:float=Field(ge=-90,le=90,allow_inf_nan=False)
    def point(self):return dict(type='Point',coordinates=[self.lng,self.lat])
class Availability(BaseModel):
    state:Literal['online','offline','unavailable']|None=None
    source:Literal['gps','locality']|None=None
    lng:float|None=Field(default=None,ge=-180,le=180,allow_inf_nan=False)
    lat:float|None=Field(default=None,ge=-90,le=90,allow_inf_nan=False)
    accuracy:float|None=Field(default=None,ge=0,le=100000,allow_inf_nan=False)
    minutes:int=Field(default=0,ge=0,le=1440)
    note:str=Field(default='',max_length=200)
    def point(self):return dict(type='Point',coordinates=[self.lng,self.lat]) if self.lng is not None and self.lat is not None else None
class Booking(BaseModel):
    requestId:str=Field(default='',pattern=r'^$|^[a-zA-Z0-9_-]{16,80}$')
    addressId:str=Field(default='',max_length=60)
    phone:OptionalPhone=''
    problem:str=Field(default="",max_length=300)
    subcategory:str=Field(default="",max_length=100)
    area:str=Field(default="",max_length=120)
    city:str=Field(default="",max_length=100)
    houseNo:str=Field(default="",max_length=80)
    street:str=Field(default="",max_length=200)
    landmark:str=Field(default="",max_length=200)
    pinCode:str=Field(default="",max_length=10,pattern=r'^$|^[0-9]{4,10}$')
    serviceId:str=Field(min_length=1,max_length=60)
    service:str=Field(default='',max_length=100)
    fee:int|None=None  # the price the customer was shown
    address:str=Field(default="",max_length=500)
    text:str=Field(min_length=1,max_length=15000)
    textLang:str=Field(default="",max_length=16)
    instructions:str=Field(default="",max_length=15000)
    instructionsLang:str=Field(default="",max_length=16)
    photos:list[str]=Field(default_factory=list,max_length=5)
    scheduled:int=0
    saveAddress:bool=False  # keep the confirmed address and position for later bookings
    lng:float|None=Field(default=None,ge=-180,le=180,allow_inf_nan=False)
    lat:float|None=Field(default=None,ge=-90,le=90,allow_inf_nan=False)

    @field_validator('text')
    @classmethod
    def check_description_words(cls, v: str) -> str:
        clean = (v or '').strip()
        if not clean:
            raise ValueError('Please describe your issue.')
        if len(clean.split()) > 500:
            raise ValueError('Issue description must be 500 words or fewer.')
        return clean

    @model_validator(mode='after')
    def validate_booking_location(self):
        if (self.lng is None) != (self.lat is None):
            raise ValueError('Both latitude and longitude are required when setting location coordinates.')
        if not self.addressId.strip():
            if not self.area.strip():
                raise ValueError('Provide a valid service locality or select a saved address.')
            parts=[self.houseNo.strip(),self.street.strip(),self.landmark.strip(),self.pinCode.strip()]
            combined=', '.join(p for p in parts if p)
            if len(self.address.strip())<4 and len(combined)<4:
                raise ValueError('Provide a valid service address (or house/flat number and street).')
        return self

    def point(self):
        return dict(type='Point',coordinates=[self.lng,self.lat]) if self.lng is not None and self.lat is not None else None
class MaterialItem(BaseModel):
    name:str=Field(min_length=1,max_length=120)
    qty:float=Field(gt=0,le=1000)
    unitPrice:int=Field(ge=0,le=1000000)
class Action(BaseModel):
    scheduled:int=0
    amount:int=Field(default=0,ge=0,le=1000000)
    conduct:int=Field(default=0,ge=0,le=5)
    action:str
    otp:str=Field(default='',pattern=r'^\d{0,6}$')
    # A whole number of stars; 0 means the action is not a rating.
    rating:int=Field(default=0,ge=0,le=5,strict=True)
    text:str=Field(default='',max_length=500)
    notes:str=Field(default='',max_length=1000)
    items:dict[Literal['labour','materials','tax','additional'],Annotated[int,Field(ge=0,le=1000000)]]={}
    materialItems:list[MaterialItem]=Field(default_factory=list,max_length=30)
class MeritPolicy(BaseModel):
    completed:int=Field(default=2,ge=0,le=20)
    cancel_early:int=Field(default=-2,ge=-50,le=0)
    cancel_late:int=Field(default=-5,ge=-50,le=0)
    unconfirmed:int=Field(default=-3,ge=-50,le=0)
    no_show:int=Field(default=-10,ge=-100,le=0)
class MeritReversal(BaseModel):
    reason:str=Field(min_length=4,max_length=300)
class AreaRequest(BaseModel):
    areas:list[str]=Field(min_length=1,max_length=30)
    reason:str=Field(default='',max_length=300)
class AgentLocalityAssignment(BaseModel):
    agent:str=Field(min_length=1,max_length=60)
    locality:str=Field(min_length=1,max_length=100)
    action:Literal['add','remove']='add'
class WorkerApplicationEdit(BaseModel):
    name:str=Field(min_length=2,max_length=80)
    phone:Phone
    email:str=Field(default='',max_length=254,pattern=r"^$|^[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")
    city:str=Field(default='',max_length=100)
    area:str=Field(min_length=1,max_length=100)
    address:str=Field(default='',max_length=300)
    experience:str=Field(default='',max_length=300)
    qualifications:str|None=Field(default=None,max_length=300)
    service:str=Field(min_length=1,max_length=100)
    additionalServices:list[str]=Field(default_factory=list,max_length=12)
    preferredAreas:list[str]=Field(default_factory=list,max_length=30)
    document:str=Field(default='',max_length=3200000)
    profilePhoto:str=Field(default='',max_length=3200000)
    addressProof:str=Field(default='',max_length=3200000)
    addressProofType:str=Field(default='',max_length=60)
    panCard:str=Field(default='',max_length=3200000)
    aadhaarFront:str=Field(default='',max_length=3200000)
    aadhaarBack:str=Field(default='',max_length=3200000)
    altIdentity:str=Field(default='',max_length=3200000)
    altIdentityType:str=Field(default='',max_length=60)
    aadhaarAlternative:bool|None=None
    liveSelfie:str=Field(default='',max_length=3200000)
    selfieCaptureMode:str=Field(default='',max_length=40)
    panNumber:str=Field(default='',max_length=20)
    aadhaarNumber:str=Field(default='',max_length=20)
    certificates:list[str]=Field(default_factory=list,max_length=10)
    removeDocuments:list[str]=Field(default_factory=list,max_length=20)
    resubmit:bool=False
    lng:float|None=Field(default=None,ge=-180,le=180,allow_inf_nan=False)
    lat:float|None=Field(default=None,ge=-90,le=90,allow_inf_nan=False)

    @model_validator(mode='after')
    def validate_coords(self):
        if (self.lng is None) != (self.lat is None):
            raise ValueError('Both latitude and longitude are required when setting coordinates.')
        return self

    def point(self):
        return dict(type='Point',coordinates=[self.lng,self.lat]) if self.lng is not None and self.lat is not None else None
class CorrectionRequest(BaseModel):
    reason:str=Field(min_length=4,max_length=400)

class DocumentVerificationAction(BaseModel):
    status:Literal['Verified','Rejected','Correction Required']
    remarks:str=Field(default='',max_length=400)

    @model_validator(mode='after')
    def require_reason(self):
        if self.status in ('Rejected','Correction Required') and not self.remarks.strip():
            raise ValueError('Write a reason so the worker knows what to correct.')
        return self
class Settings(BaseModel):
    cohort:int=Field(default=3,ge=2,le=100)
    minimum:int=Field(default=5,ge=1,le=1000)
    speed:int=Field(default=20,ge=1,le=100)
    weights:list[Annotated[int,Field(ge=0,le=100)]]=Field(default=[30,25,15,10,10,5,5],min_length=7,max_length=7)
    radii:list[Annotated[float,Field(gt=0,le=100)]]=Field(min_length=3,max_length=3)
    seconds:int=Field(ge=5,le=300)
    fresh:int=Field(ge=30,le=600)
    commission:int=Field(ge=0,le=100)
