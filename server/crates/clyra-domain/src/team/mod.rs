//! Teams: who may change what on one (T2), and how deep sub-teams go (T20).

use crate::shared::string_enum;

string_enum!(
    /// Who a team hands a kind of management to (`team.member_manage`, `team.settings_manage`).
    TeamPermission {
        Owners = "owners",
        Members = "members",
    }
);

string_enum!(
    /// Someone's role on a team (`team_member.role`).
    TeamMemberRole {
        Owner = "owner",
        Member = "member",
    }
);

/// Levels of sub-teams below a top-level team in the Community edition.
pub const COMMUNITY_MAX_TEAM_DEPTH: u32 = 1;
/// The most any edition allows; the code handles any depth up to it.
pub const MAX_TEAM_DEPTH: u32 = 5;

string_enum!(
    /// Whether members may join a team themselves (`team.join_policy`). Private teams are
    /// invite-only.
    TeamJoinPolicy {
        Open = "open",
        Invite = "invite",
    }
);

string_enum!(
    /// Who sees a private sub-team besides its members (T21, `team.sub_access`): `Restricted`
    /// opens it to the parent's members, `Private` keeps it closed.
    TeamSubAccess {
        Restricted = "restricted",
        Private = "private",
    }
);
