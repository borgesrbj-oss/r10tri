-- A conexão com a aplicação assume esta função apenas em transações com
-- identidade autenticada. A função não é dona de tabelas nem pode abrir sessão.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gotri_scoped_reader') THEN
        CREATE ROLE gotri_scoped_reader NOLOGIN NOINHERIT NOBYPASSRLS;
    ELSIF EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'gotri_scoped_reader'
            AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication)
    ) THEN
        RAISE EXCEPTION 'A função de leitura Gotri existente tem privilégios incompatíveis.';
    END IF;
END $$;
GRANT gotri_scoped_reader TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO gotri_scoped_reader;

CREATE FUNCTION public.gotri_read_athlete(target_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public."User" actor
        WHERE actor.id = current_setting('gotri.actor_id', true)
          AND actor."blockedAt" IS NULL AND actor."archivedAt" IS NULL
          AND NOT actor."mustChangePassword"
          AND (
            (actor.id = target_id AND actor.role IN ('atleta', 'coach'))
            OR (actor.role = 'coach' AND EXISTS (
                SELECT 1
                FROM public."CoachAthlete" link
                JOIN public."User" athlete ON athlete.id = link."athleteId" AND athlete.role = 'atleta'
                WHERE link."coachId" = actor.id AND link."athleteId" = target_id AND link.status = 'active'
            ))
          )
    )
$$;
REVOKE ALL ON FUNCTION public.gotri_read_athlete(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gotri_read_athlete(text) TO gotri_scoped_reader;

ALTER TABLE public."TrainingPlan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Workout" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."WorkoutLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AthleteProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TargetRace" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."WeightLog" ENABLE ROW LEVEL SECURITY;

CREATE POLICY gotri_owned_plan_select ON public."TrainingPlan"
    FOR SELECT TO gotri_scoped_reader USING (public.gotri_read_athlete("userId"));
CREATE POLICY gotri_owned_workout_select ON public."Workout"
    FOR SELECT TO gotri_scoped_reader USING (public.gotri_read_athlete("userId"));
CREATE POLICY gotri_owned_log_select ON public."WorkoutLog"
    FOR SELECT TO gotri_scoped_reader USING (public.gotri_read_athlete("userId"));
CREATE POLICY gotri_owned_profile_select ON public."AthleteProfile"
    FOR SELECT TO gotri_scoped_reader USING (public.gotri_read_athlete("userId"));
CREATE POLICY gotri_owned_race_select ON public."TargetRace"
    FOR SELECT TO gotri_scoped_reader USING (public.gotri_read_athlete("userId"));
CREATE POLICY gotri_owned_weight_select ON public."WeightLog"
    FOR SELECT TO gotri_scoped_reader USING (public.gotri_read_athlete("userId"));

GRANT SELECT ON public."TrainingPlan", public."Workout", public."WorkoutLog",
    public."TargetRace", public."WeightLog" TO gotri_scoped_reader;
GRANT SELECT ("userId", "runThresholdPace", "testRunPace", "testRun3km", "runPace",
    "ftp", "testFTP20min", "testFTPEstimated") ON public."AthleteProfile" TO gotri_scoped_reader;
