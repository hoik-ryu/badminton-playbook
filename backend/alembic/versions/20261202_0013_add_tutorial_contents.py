"""add tutorial contents (versioned content source) and content versions on records

(CP-010, 기획 r21 C-42·ASM-034) 튜토리얼 콘텐츠 원본을 파일에서 DB로 옮깁니다.

- tutorial_contents: 키(등록부 'registry' 또는 스테이지 ID)별 초안·공개·지난 공개(이력). 키마다 초안·공개는 최대 1개
- tutorial_runs.content_version, tutorial_progress.best_version·first_passed_version 추가. 기존 행은 null(버전 미상)
- 데이터 이전: 저장소의 stage_registry.json과 content/*.json을 공개 버전 1로 그대로 넣습니다(이미 행이 있으면 건너뜀).
  기존 진행 기록 값은 바꾸지 않습니다.
- downgrade: 추가한 열과 테이블을 지웁니다(그 사이 만든 초안·버전 이력도 함께 사라짐 — 되돌리기 전에 JSON으로 내보내 두세요).

주의: 작성·검증은 임시 PostgreSQL에서만 합니다. 로컬 개발 DB·운영 DB(Neon) 적용은 사용자가 합니다.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-02 12:00:00

"""
import json
from collections.abc import Sequence
from pathlib import Path

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = '0013'
down_revision: str | None = '0012'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SEED_DIR = Path(__file__).resolve().parents[2] / 'app' / 'modules' / 'tutorial'
JSON_TYPE = sa.JSON().with_variant(postgresql.JSONB(), 'postgresql')


def _seed_rows() -> list[dict[str, object]]:
    from app.modules.tutorial.content import content_hash, parse_stage
    from app.modules.tutorial.source import registry_hash

    rows: list[dict[str, object]] = []
    reg = json.loads((SEED_DIR / 'stage_registry.json').read_text(encoding='utf-8'))
    rows.append({'key': 'registry', 'body': reg, 'content_hash': registry_hash(reg)})
    for f in sorted((SEED_DIR / 'content').glob('*.json')):
        raw = json.loads(f.read_text(encoding='utf-8'))
        rows.append({'key': raw['id'], 'body': raw, 'content_hash': content_hash(parse_stage(raw))})
    return rows


def upgrade() -> None:
    op.create_table(
        'tutorial_contents',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('key', sa.String(length=32), nullable=False),
        sa.Column('version', sa.Integer(), nullable=True),
        sa.Column('state', sa.String(length=10), nullable=False),
        sa.Column('body', JSON_TYPE, nullable=False),
        sa.Column('content_hash', sa.String(length=16), nullable=False),
        sa.Column('base_version', sa.Integer(), nullable=True),
        sa.Column('author_id', sa.Uuid(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('published_at', sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("state IN ('draft', 'published', 'archived')", name='ck_tutorial_contents_state'),
        sa.ForeignKeyConstraint(['author_id'], ['users.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('uq_tutorial_contents_key_version', 'tutorial_contents', ['key', 'version'], unique=True)
    op.create_index('uq_tutorial_contents_one_draft', 'tutorial_contents', ['key'], unique=True,
                    postgresql_where=sa.text("state = 'draft'"))
    op.create_index('uq_tutorial_contents_one_published', 'tutorial_contents', ['key'], unique=True,
                    postgresql_where=sa.text("state = 'published'"))
    op.add_column('tutorial_runs', sa.Column('content_version', sa.Integer(), nullable=True))
    op.add_column('tutorial_progress', sa.Column('best_version', sa.Integer(), nullable=True))
    op.add_column('tutorial_progress', sa.Column('first_passed_version', sa.Integer(), nullable=True))

    # 데이터 이전: 기존 파일을 공개 버전 1로(이미 있으면 건너뜀 — 다시 실행해도 같은 결과)
    conn = op.get_bind()
    if conn.execute(sa.text('SELECT count(*) FROM tutorial_contents')).scalar():
        return
    table = sa.table(
        'tutorial_contents',
        sa.column('key', sa.String), sa.column('version', sa.Integer), sa.column('state', sa.String),
        sa.column('body', JSON_TYPE), sa.column('content_hash', sa.String), sa.column('published_at', sa.DateTime(timezone=True)),
    )
    now = conn.execute(sa.text('SELECT now()')).scalar()
    op.bulk_insert(table, [
        {**r, 'version': 1, 'state': 'published', 'published_at': now} for r in _seed_rows()
    ])


def downgrade() -> None:
    op.drop_column('tutorial_progress', 'first_passed_version')
    op.drop_column('tutorial_progress', 'best_version')
    op.drop_column('tutorial_runs', 'content_version')
    op.drop_index('uq_tutorial_contents_one_published', table_name='tutorial_contents')
    op.drop_index('uq_tutorial_contents_one_draft', table_name='tutorial_contents')
    op.drop_index('uq_tutorial_contents_key_version', table_name='tutorial_contents')
    op.drop_table('tutorial_contents')
