from sqlalchemy import Column, Integer, String, Float, DateTime, ForeignKey, Boolean
from sqlalchemy.orm import relationship
from datetime import datetime
from .database import Base

class Scene(Base):
    __tablename__ = "scenes"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    status = Column(String, default="pending")
    training_progress = Column(Float, default=0.0)
    model_path = Column(String, nullable=True)

    photos = relationship("Photo", back_populates="scene", cascade="all, delete-orphan")
    training_tasks = relationship("TrainingTask", back_populates="scene")

class Photo(Base):
    __tablename__ = "photos"

    id = Column(Integer, primary_key=True, index=True)
    scene_id = Column(Integer, ForeignKey("scenes.id"))
    filename = Column(String)
    file_path = Column(String)
    order = Column(Integer, default=0)
    uploaded_at = Column(DateTime, default=datetime.utcnow)

    scene = relationship("Scene", back_populates="photos")

class TrainingTask(Base):
    __tablename__ = "training_tasks"

    id = Column(Integer, primary_key=True, index=True)
    scene_id = Column(Integer, ForeignKey("scenes.id"))
    task_id = Column(String, index=True)
    status = Column(String, default="pending")
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    error_message = Column(String, nullable=True)

    scene = relationship("Scene", back_populates="training_tasks")
