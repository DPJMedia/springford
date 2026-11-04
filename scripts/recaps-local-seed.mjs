const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export async function seedLocalRecaps(db, passwordHash) {
  const towns = [
    ["spring-city", "Spring City"],
    ["royersford", "Royersford"],
    ["limerick", "Limerick"],
    ["upper-providence", "Upper Providence"],
    ["school-district", "School District"],
    ["politics", "Politics"],
    ["business", "Business"],
    ["events", "Events"],
    ["opinion", "Opinion"],
  ];
  for (const [i, slug, name, domain, sections] of [
    [1, "spring-ford", "Spring-Ford Press", "springford.press", towns],
    [
      2,
      "phoenixville",
      "Phoenixville Press",
      "phoenixville.press",
      [
        ["phoenixville", "Phoenixville"],
        ["schuylkill", "Schuylkill Township"],
        ["east-pikeland", "East Pikeland"],
        ["business", "Business"],
        ["events", "Events"],
        ["opinion", "Opinion"],
      ],
    ],
    [
      3,
      "pottstown",
      "Pottstown Press",
      "pottstown.press",
      [["local", "Local News"]],
    ],
  ]) {
    await db.query(
      "INSERT INTO tenants(id,slug,name,domain,is_active,from_email,from_name,section_config)VALUES($1,$2,$3,$4,true,$5,$3,$6)",
      [
        id(i),
        slug,
        name,
        domain,
        "admin@dpjmedia.com",
        [
          { slug: "hero", label: "Hero" },
          ...sections.map(([slug, label]) => ({ slug, label })),
          ...(i !== 3
            ? [{ slug: "meeting-recaps", label: "Meeting Recaps" }]
            : []),
        ],
      ],
    );
  }
  for (const [n, kind, name] of [
    [11, "editor", "Local Editor"],
    [12, "reader", "Test Reader"],
    [13, "premium", "Premium Reader"],
  ]) {
    const email = kind + "@local.press";
    await db.query("INSERT INTO auth.users VALUES($1,$2,$3,$4)", [
      id(n),
      email,
      passwordHash("RecapsLocal!26"),
      { full_name: name, username: kind },
    ]);
    await db.query(
      "INSERT INTO user_profiles(id,email,username,full_name,is_admin,is_super_admin,newsletter_subscribed,created_at,updated_at)VALUES($1,$2,$3,$4,$5,$5,false,now(),now())",
      [id(n), email, kind, name, kind === "editor"],
    );
  }
  await db.query(
    "INSERT INTO meeting_recap_subscriptions(user_id,status,paid_through)VALUES($1,'active',now()+interval '365 days')",
    [id(13)],
  );
  await db.query(
    "INSERT INTO authors(id,name,slug,title,bio,is_active)VALUES($1,$2,$3,$4,$5,true)",
    [
      id(20),
      "Press Editorial Team",
      "press-editorial-team",
      "Local journalism, thoughtfully reviewed",
      "This is an isolated local prototype. The meeting recaps on this preview are fictional samples for testing.",
    ],
  );
  for (const tenant of [1, 2])
    await db.query(
      "INSERT INTO author_tenants(author_id,tenant_id)VALUES($1,$2)",
      [id(20), id(tenant)],
    );
  const entries = [
    [101, 1, "Spring City", "spring-city", "2026-10-17"],
    [102, 1, "Limerick", "limerick", "2026-10-14"],
    [103, 1, "Royersford", "royersford", "2026-10-13"],
    [104, 1, "Upper Providence", "upper-providence", "2026-10-12"],
    [105, 2, "Phoenixville", "phoenixville", "2026-10-15"],
    [106, 2, "Schuylkill Township", "schuylkill", "2026-10-14"],
    [107, 2, "East Pikeland", "east-pikeland", "2026-10-13"],
  ];
  for (const [n, tenant, town, section, date] of entries) {
    const md = date.slice(5).replace("-", "/");
    const title = `${town} Meeting Recap ${md}`;
    const blocks = [
      {
        id: "intro",
        type: "text",
        order: 0,
        content: `This is a fictional sample recap for testing the local preview. At this ${town} meeting, officials discussed neighborhood priorities, routine borough business and the next steps residents can follow. This opening is visible before the paywall.`,
      },
      {
        id: "decisions",
        type: "text",
        order: 1,
        content: `## The decisions that matter\n\nIn this demonstration, the board discussed maintenance of public spaces, a proposed pedestrian improvement and the schedule for reviewing next year’s budget. Members asked staff to bring cost estimates and a clearer project timeline to the next session.\n\nNo real municipal decisions are reported in this sample. The details exist only to let you test how a complete Meeting Recap reads with your normal article layout and advertising.`,
      },
      {
        id: "discussion",
        type: "text",
        order: 2,
        content: `## What residents raised\n\nSpeakers in this fictional example asked for clearer updates on road work, accessible meeting materials and opportunities to give feedback before a final vote. Officials agreed that the next public notice should explain the choices in plain language.\n\nThe recap separates discussion from action: an item mentioned during a meeting is not necessarily approved, funded or scheduled.`,
      },
      {
        id: "next",
        type: "text",
        order: 3,
        content: `## What happens next\n\nThe next demonstration meeting is expected to revisit estimates and public feedback. Residents should consult the actual municipality’s official calendar, agenda and minutes for accurate information.\n\n### At a glance\n\n- Budget: review continues in this fictional example.\n- Public improvements: staff will return with options.\n- Community feedback: another opportunity will be announced.\n\nYou have reached the end of this sample recap. A premium account can read every recap across both publications; a free reader keeps access to the recap used for their free allowance.`,
      },
    ];
    await db.query(
      "INSERT INTO articles(id,tenant_id,title,slug,excerpt,content,content_blocks,status,published_at,section,sections,category,author_name,primary_author_id,visibility,meeting_date,meeting_town,view_count,share_count,is_advertisement,ai_assisted,allow_comments)VALUES($1,$2,$3,$4,$5,$6,$7,'published',now()-interval '1 day',$8,$9,'Meeting Recap','Press Editorial Team',$10,'public',$11,$12,10,0,false,false,true)",
      [
        id(n),
        id(tenant),
        title,
        section + "-meeting-recap-" + date,
        "Local preview sample: the key discussion, decisions and next steps from " +
          town +
          ".",
        blocks.map((b) => b.content).join("\n\n"),
        blocks,
        section,
        ["meeting-recaps", section],
        id(20),
        date,
        town,
      ],
    );
  }
  for (const [n, tenant, title, section] of [
    [201, 1, "Your neighborhood news, free for everyone", "spring-city"],
    [202, 1, "What’s happening around Limerick this week", "limerick"],
    [203, 2, "A guide to the week ahead in Phoenixville", "phoenixville"],
  ]) {
    await db.query(
      "INSERT INTO articles(id,tenant_id,title,slug,excerpt,content,content_blocks,status,published_at,section,sections,author_name,visibility,image_url,use_featured_image,view_count,share_count)VALUES($1,$2,$3,$4,$5,$6,$7,'published',now()-interval '2 days',$8,$9,'Press Editorial Team','public',$10,true,20,0)",
      [
        id(n),
        id(tenant),
        title,
        "free-local-news-" + n,
        "Regular news remains free. This sample story is here to show that only Meeting Recaps use the new paid access.",
        "## Local news stays open\n\nThis is a local preview story. Regular articles remain freely available to every reader, whether or not they have an account or a Meeting Recaps subscription.\n\nExplore the new Meeting Recaps section for the separate metered coverage.",
        [
          {
            id: "text",
            type: "text",
            order: 0,
            content:
              "## Local news stays open\n\nThis is a local preview story. Regular articles remain freely available to everyone.\n\nThe paid subscription covers Meeting Recaps only, across Spring-Ford Press and Phoenixville Press.",
          },
        ],
        section,
        [section, "hero"],
        "/api/meeting-recaps/thumbnail?town=Local%20News&date=2026-10-17",
      ],
    );
  }
  const slots = [
    "homepage-banner",
    "article-after-image",
    "article-inline-1",
    "article-inline-2",
    "article-mobile-inline",
    "article-sidebar-top",
    "article-sidebar-bottom",
    "article-mobile-end",
    "article-mobile-after-image",
    "article-mobile-below-tags",
  ];
  for (const tenant of [1, 2])
    for (const [slotIndex, slot] of slots.entries()) {
      const ad = id(1000 + tenant * 100 + slotIndex);
      await db.query(
        "INSERT INTO ads(id,tenant_id,title,image_url,link_url,ad_slot,is_active,start_date,end_date,display_order,fill_section)VALUES($1,$2,'Local advertising preview','/meeting-recaps-demo-ad.svg','/advertise',$3,true,now()-interval '1 day',now()+interval '1 year',0,false)",
        [ad, id(tenant), slot],
      );
      await db.query(
        "INSERT INTO ad_slot_assignments(id,tenant_id,ad_id,ad_slot,fill_section)VALUES($1,$2,$3,$4,false)",
        [id(2000 + tenant * 100 + slotIndex), id(tenant), ad, slot],
      );
    }
}
