"""Upload API schemas."""
from pydantic import BaseModel, Field


class PresignIn(BaseModel):
    project_id: str = Field(description="项目 ID")
    sample_name: str = Field(description="样本显示名称")
    filename: str = Field(description="要上传的文件名")
    content_type: str = Field(description="文件 MIME 类型", examples=["application/gzip"])


class PresignOut(BaseModel):
    upload_url: str = Field(description="客户端用于 PUT 文件的上传地址（本地存储时为带签名的后端地址）")
    oss_key: str = Field(description="文件最终存储的 object key")


class CompleteIn(BaseModel):
    project_id: str = Field(description="项目 ID")
    sample_name: str = Field(description="样本显示名称")
    sample_id: str = Field(description="样本唯一标识")
    oss_key: str = Field(description="上传完成后返回的 object key")
    file_type: str = Field(description="文件类型：barcodes、features、matrix、h5、h5ad、rds")


class CompleteOut(BaseModel):
    status: str = Field(description="注册状态")
    oss_key: str = Field(description="文件 object key")


class LocalUploadOut(BaseModel):
    status: str = Field(description="上传状态")
    size: int = Field(description="接收到的文件大小（字节）")
