"""
短信 OTP 服务。
- 无 SMS 配置时：Mock 模式，OTP 打印到日志，同时在响应中返回（仅开发用）
- 配置了阿里云 SMS 时：调用阿里云短信 API 发送真实短信
OTP 存入 Redis，TTL 5 分钟，同一手机号 60 秒内不能重复发送。
"""
import random
import logging
import json
import hmac
import hashlib
import base64
import urllib.parse
import uuid
from datetime import datetime, timezone
from typing import Optional
import httpx
import redis.asyncio as aioredis
from config import settings

logger = logging.getLogger(__name__)

OTP_TTL = 300       # 5 分钟
OTP_COOLDOWN = 60   # 60 秒冷却


def _redis():
    return aioredis.from_url(settings.redis_url, decode_responses=True)


def _gen_otp() -> str:
    return str(random.randint(100000, 999999))


async def send_otp(phone: str) -> dict:
    """发送 OTP 到手机号，返回 {"sent": True, "mock_code": "..."(仅dev)}"""
    r = _redis()
    cooldown_key = f"otp_cd:{phone}"
    otp_key = f"otp:{phone}"

    async with r:
        if await r.exists(cooldown_key):
            ttl = await r.ttl(cooldown_key)
            raise ValueError(f"请 {ttl} 秒后再试")

        code = _gen_otp()
        await r.setex(otp_key, OTP_TTL, code)
        await r.setex(cooldown_key, OTP_COOLDOWN, "1")

        if not settings.sms_access_key_id:
            if not settings.sms_mock:
                raise RuntimeError("SMS is not configured")
            # Mock 模式（SMS_MOCK=true，仅限本地开发）
            logger.warning("📱 [SMS MOCK] %s → OTP: %s", phone, code)
            return {"sent": True, "mock_code": code}

        # 阿里云短信
        await _aliyun_sms(phone, code)
        return {"sent": True}


async def verify_otp(phone: str, code: str) -> bool:
    r = _redis()
    async with r:
        stored = await r.get(f"otp:{phone}")
        if stored and stored == code:
            await r.delete(f"otp:{phone}")
            return True
        return False


async def _aliyun_sms(phone: str, code: str):
    """调用阿里云 POP API 发送短信。"""
    params = {
        "Action": "SendSms",
        "Version": "2017-05-25",
        "Format": "JSON",
        "RegionId": "cn-hangzhou",
        "AccessKeyId": settings.sms_access_key_id,
        "SignatureMethod": "HMAC-SHA1",
        "SignatureVersion": "1.0",
        "SignatureNonce": str(uuid.uuid4()),
        "Timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "PhoneNumbers": phone,
        "SignName": settings.sms_sign_name,
        "TemplateCode": settings.sms_template_code,
        "TemplateParam": json.dumps({"code": code}),
    }
    sorted_params = sorted(params.items())
    query = urllib.parse.urlencode(sorted_params)
    str_to_sign = "POST&%2F&" + urllib.parse.quote(query, safe="")
    key = (settings.sms_access_key_secret + "&").encode()
    sig = base64.b64encode(hmac.new(key, str_to_sign.encode(), hashlib.sha1).digest()).decode()
    params["Signature"] = sig

    async with httpx.AsyncClient() as client:
        resp = await client.post("https://dysmsapi.aliyuncs.com/", data=params, timeout=10)
        result = resp.json()
        if result.get("Code") != "OK":
            raise RuntimeError(f"短信发送失败: {result.get('Message')}")
