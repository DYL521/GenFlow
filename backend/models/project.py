from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel

class GroupDef(BaseModel):
    name: str
    color: str

class SampleMeta(BaseModel):
    sample_id: str
    name: str
    group: str
    oss_prefix: Optional[str] = None

class GroupingConfig(BaseModel):
    groups: List[GroupDef] = []
    samples: List[SampleMeta] = []
    control_group: Optional[str] = None
    disease_group: Optional[str] = None

class StepProgress(BaseModel):
    step: int
    name: str
    status: str = "pending"    # pending | running | done | failed
    progress_pct: int = 0
    message: str = ""
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None

class Project(Document):
    user_id: PydanticObjectId
    name: str
    description: str = ""
    status: str = "pending"    # pending | running | completed | failed
    grouping: Optional[GroupingConfig] = None
    parameters: dict = {}
    steps: List[StepProgress] = []
    result_url: Optional[str] = None
    error_message: Optional[str] = None
    created_at: datetime = None
    completed_at: Optional[datetime] = None

    def model_post_init(self, __context):
        if self.created_at is None:
            self.created_at = datetime.now(timezone.utc)

    class Settings:
        name = "projects"
