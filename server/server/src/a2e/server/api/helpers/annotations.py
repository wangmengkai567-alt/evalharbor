from strawberry.relay import GlobalID

from a2e.db.models import AnnotationConfig
from a2e.db.types.annotation_configs import AnnotationConfigType
from a2e.server.types import DbSessionFactory


def get_user_identifier(user_id: int) -> str:
    """
    Generates an annotation identifier unique to the user.
    """
    user_gid = str(GlobalID(type_name="User", node_id=str(user_id)))
    return f"px-app:{user_gid}"


def validate_annotation_config_name(name: str) -> None:
    if name == "note":
        raise ValueError("The name 'note' is reserved for span notes")


async def insert_annotation_config(
    db: DbSessionFactory, name: str, config: AnnotationConfigType
) -> AnnotationConfig:
    async with db() as session:
        annotation_config = AnnotationConfig(name=name, config=config)
        session.add(annotation_config)
        await session.commit()
        return annotation_config


async def replace_annotation_config(
    db: DbSessionFactory, config_id: int, name: str, config: AnnotationConfigType
) -> AnnotationConfig | None:
    async with db() as session:
        annotation_config = await session.get(AnnotationConfig, config_id)
        if annotation_config is None:
            return None
        annotation_config.name = name
        annotation_config.config = config
        await session.commit()
        return annotation_config
