import { getCourseStatistics } from '../store';
import { useState, useEffect } from 'react';
import { Layers } from 'lucide-react';

export default function CourseCard({ course, onDetails, onStudy }) {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let active = true;

    getCourseStatistics(course)
      .then((data) => {
        if (!active) return;
        setStats({
          id: course.id,
          due: data?.due ?? 0,
          newCount: data?.new ?? 0,
        });
      })
      .catch(() => {
        if (!active) return;
        setStats({ id: course.id, due: 0, newCount: 0 });
      });

    return () => {
      active = false;
    };
  }, [course]);

  const loaded = stats?.id === course.id;
  const due = loaded ? stats.due : 0;
  const newCount = loaded ? stats.newCount : 0;
  const caughtUp = loaded && due === 0 && newCount === 0;

  return (
    <div className="course-card" style={{ '--accent': course.color }} onClick={() => onDetails(course.id)}>
      <div className="course-card-accent" />
      <div className="course-card-body">
        <div className="course-icon">
          <Layers size={22} />
        </div>
        <h3 className="course-name">{course.name}</h3>
        <p className="course-desc">{course.description}</p>
        <div className="course-badges">
          {loaded && due > 0 && <span className="badge badge-due">{due} due</span>}
          {loaded && newCount > 0 && <span className="badge badge-new">{newCount} new</span>}
          {caughtUp && (
            <span className="badge badge-done">All caught up!</span>
          )}
        </div>
      </div>
      <button
        type="button"
        className="btn-study"
        onClick={(event) => {
          event.stopPropagation();
          onStudy(course.id);
        }}
        disabled={caughtUp}
      >
        Study now
      </button>
    </div>
  );
}
