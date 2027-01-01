use crate::shared::string_enum;

string_enum!(
    /// A member's role in a workspace (`member.role`).
    Role {
        Owner = "owner",
        Admin = "admin",
        Member = "member",
        Guest = "guest",
    }
);

impl Role {
    pub fn is_admin(self) -> bool {
        matches!(self, Self::Owner | Self::Admin)
    }
}

string_enum!(
    /// Whether a membership counts (`member.status`). A suspended member, or one who left, keeps
    /// their history and is treated as an outsider.
    MemberStatus {
        Active = "active",
        Suspended = "suspended",
    }
);
