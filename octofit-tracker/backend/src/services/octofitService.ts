import { Activity, Team, User, Workout } from '../models/index.js';
import mongoose from 'mongoose';

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(input: unknown) {
  if (!isRecord(input)) throw httpError(400, 'Activity input is required');

  const { userId, teamId, type, minutes } = input;
  if (
    typeof userId !== 'string'
    || typeof teamId !== 'string'
    || typeof type !== 'string'
    || !type.trim()
    || typeof minutes !== 'number'
    || !Number.isFinite(minutes)
    || minutes < 1
  ) {
    throw httpError(400, 'Valid userId, teamId, type, and minutes are required');
  }
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(teamId)) {
    throw httpError(400, 'Activity references must be valid IDs');
  }

  const [user, team] = await Promise.all([
    User.findById(userId).lean(),
    Team.findById(teamId).lean(),
  ]);
  if (!user || !team) throw httpError(404, 'Activity user or team was not found');

  const activity = await Activity.create({
    user: user._id,
    team: team._id,
    type: type.trim(),
    minutes,
    points: minutes,
    occurredAt: new Date(),
  });
  return activity.toObject();
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(input: unknown) {
  if (!isRecord(input) || typeof input.name !== 'string' || !input.name.trim()) {
    throw httpError(400, 'A team name is required');
  }
  if (typeof input.mascot !== 'string' || !input.mascot.trim()) {
    throw httpError(400, 'A team mascot is required');
  }

  const rawMembers = Array.isArray(input.members) ? input.members : [];
  const memberIds = rawMembers.filter((member): member is string =>
    typeof member === 'string' && mongoose.isValidObjectId(member),
  );
  const uniqueMemberIds = [...new Set(memberIds)];
  if (rawMembers.length > 0 && uniqueMemberIds.length !== rawMembers.length) {
    throw httpError(400, 'Team members must be valid IDs');
  }

  const members = uniqueMemberIds.length
    ? await User.find({ _id: { $in: uniqueMemberIds } }).select('_id').lean()
    : [];
  if (members.length !== uniqueMemberIds.length) {
    throw httpError(404, 'One or more team members were not found');
  }

  const team = await Team.create({
    name: input.name.trim(),
    mascot: input.mascot.trim(),
    members: members.map((member) => member._id),
  });
  if (members.length) {
    await User.updateMany(
      { _id: { $in: members.map((member) => member._id) } },
      { $set: { team: team._id } },
    );
  }
  return team.toObject();
}

export async function getLeaderboard() {
  const totals = await Activity.aggregate([
    {
      $group: {
        _id: '$team',
        totalPoints: { $sum: '$points' },
      },
    },
  ]);
  const teams = await Team.find({
    _id: { $in: totals.map((entry) => entry._id) },
  }).lean();
  const teamNames = new Map(teams.map((team) => [team._id.toString(), team.name]));

  return totals
    .map((entry) => ({
      teamName: teamNames.get(entry._id.toString()) ?? 'Unknown team',
      totalPoints: entry.totalPoints,
    }))
    .sort((left, right) => right.totalPoints - left.totalPoints || left.teamName.localeCompare(right.teamName))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export async function suggestWorkouts(userEmail: string) {
  const user = await User.findOne({ email: userEmail.trim().toLowerCase() }).lean();
  if (!user) throw httpError(404, 'User was not found');

  const recentActivities = await Activity.find({ user: user._id })
    .sort({ occurredAt: -1 })
    .limit(5)
    .lean();
  const recentType = recentActivities[0]?.type?.trim().toLowerCase();
  const goal = user.fitnessGoal.trim().toLowerCase();

  const focus = ['run', 'walk', 'cycle'].includes(recentType ?? '')
    ? 'endurance'
    : recentType === 'strength'
      ? 'strength'
      : goal;

  const matching = await Workout.find({ focus }).lean();
  const suggestions = matching.length
    ? matching
    : await Workout.find().lean();

  return suggestions.map((workout) => ({
    ...workout,
    reason: recentActivities.length
      ? `Recent ${recentType ?? 'activity'} activity and your ${goal} goal suggest ${workout.focus} training.`
      : `Your ${goal} goal suggests ${workout.focus} training.`,
  }));
}

export { User };
