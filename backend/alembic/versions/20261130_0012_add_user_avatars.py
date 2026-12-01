"""add user avatars and avatar events

(CP-005, 기획 r18 C-39) 프로필 사진(선택).

- user_avatars: 회원당 1행(256px WebP bytea, 무작위 조회 키 avatar_key 고유). 회원이 지워지면 함께 지움(CASCADE)
- user_avatar_events: 등록·삭제·운영진 삭제 감사 기록(추가만, 사진 미저장). 운영진 삭제는 이유 필수(CHECK)
- 기존 행은 바꾸지 않습니다(사진 없음 = 기본 이미지). downgrade는 두 테이블을 지웁니다.

주의: 작성·검증은 임시 PostgreSQL에서만 합니다. 로컬 개발 DB·운영 DB(Neon) 적용은 별도로 합니다.

Revision ID: 0012
Revises: 0011
Create Date: 2026-11-30 18:00:00

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '0012'
down_revision: str | None = '0011'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'user_avatars',
        sa.Column('user_id', sa.Uuid(), nullable=False),
        sa.Column('avatar_key', sa.String(length=32), nullable=False),
        sa.Column('image', sa.LargeBinary(), nullable=False),
        sa.Column('content_type', sa.String(length=20), server_default='image/webp', nullable=False),
        sa.Column('width', sa.SmallInteger(), nullable=False),
        sa.Column('height', sa.SmallInteger(), nullable=False),
        sa.Column('bytes', sa.Integer(), nullable=False),
        sa.Column('sha256', sa.String(length=64), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('user_id'),
        sa.UniqueConstraint('avatar_key'),
    )
    op.create_table(
        'user_avatar_events',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('target_user_id', sa.Uuid(), nullable=True),
        sa.Column('actor_id', sa.Uuid(), nullable=True),
        sa.Column('action', sa.String(length=20), nullable=False),
        sa.Column('reason', sa.String(length=200), nullable=True),
        sa.Column('at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("action IN ('set', 'remove', 'admin_remove')", name='ck_user_avatar_events_action'),
        sa.CheckConstraint("action <> 'admin_remove' OR reason IS NOT NULL", name='ck_user_avatar_events_reason'),
        sa.ForeignKeyConstraint(['actor_id'], ['users.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['target_user_id'], ['users.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_user_avatar_events_target_user_id', 'user_avatar_events', ['target_user_id'])


def downgrade() -> None:
    op.drop_index('ix_user_avatar_events_target_user_id', table_name='user_avatar_events')
    op.drop_table('user_avatar_events')
    op.drop_table('user_avatars')
