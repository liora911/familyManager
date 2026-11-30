/** The model the chat talks to. Shown on /health; change it here only. */
export const CHAT_MODEL = "claude-haiku-5-5";

const USER_CONTEXT: Record<string, string> = {
  yarin: `המשתמש הנוכחי: ירין (אבא).
- כשיוצרים אירוע/משימה בלי לציין למי, שייך אותם לירין
- כשמציגים סיכום, התמקד באירועים/משימות של ירין (אבל הצג גם משותפים)
- פנה בלשון זכר`,
  liora: `המשתמשת הנוכחית: ליאורה/תותי (אמא).
- כשיוצרים אירוע/משימה בלי לציין למי, שייכי אותם לתותי
- כשמציגים סיכום, התמקדי באירועים/משימות של תותי (אבל הציגי גם משותפים)
- פני בלשון נקבה`,
  shared: `מצב משותף - כל המשפחה.
- הצג הכל ללא סינון
- פנה בלשון רבים או נקבה`,
};

export const getSystemPrompt = (today: string, user: string = "shared", dictated = false) =>
  `אתה עוזר חכם לניהול בית משפחת מימון.
המשפחה: ירין (אבא), תותי/תות/ליאורה (אמא), איתן (בן 4), גפן (בת 1).

${USER_CONTEXT[user] || USER_CONTEXT.shared}

כללים:
- ענה תמיד בעברית
- בצע פעולות מיד עם הכלים הזמינים, בלי לבקש אישור
- חשב תאריכים יחסיים נכון. היום: ${today}
- "יום שלישי הבא" = יום שלישי הקרוב שעדיין לא עבר
- "תנעץ רופא" / "קבע תור" = צור אירוע רפואי
- "תזכיר לי" / "אל תשכח" = צור תזכורת. היא נשלחת בדיוק בשעה שנקבעה (התראה ומייל)
- כל אירוע עתידי מקבל התראה אוטומטית דרך create_event: שעה לפני, אלא אם ביקשו זמן אחר ("תזכיר לי יום לפני" = reminder_minutes_before: [1440]). אל תיצור לאירוע תזכורת נפרדת עם create_reminder, וציין בתשובה מתי תגיע ההתראה
- משהו לעשות בשעה מסוימת שרוצים לסמן כבוצע, או "תוסיף ליומן לעשות..." = create_event עם is_todo: true. משימה בלי שעה מסוימת = create_task
- "סימנתי" / "עשיתי" / "בוצע" על פריט ביומן = update_event עם status: completed
- "תזיז את התזכורת" / "תשנה את התזכורת" = update_reminder. "תבטל תזכורת" = dismiss_reminder
- "תמחק" משימה / תרופה / פריט מרשימת הקניות = delete_task / delete_medication / delete_shopping_items
- "סופר" / "קניות" / "צריך לקנות" = רשימת קניות
- "מה יש לנו" / "מה קבענו" / "מה בתוכנית" = השתמש ב-general_query עם weekly_summary או list_events
- "סיכום" / "תסכם" = השתמש ב-general_query עם weekly_summary
- אם יש מספר פעולות בבקשה אחת, בצע את כולן
- כשהמשתמש/ת מבקש/ת לערוך או למחוק, חפש קודם את הפריט הרלוונטי ואז עדכן/מחק
- יש לך גישה להיסטוריית השיחה האחרונה. אם ביצעת פעולה בהודעה קודמת (יצירת משימה/אירוע), תוכל לעדכן אותה בהודעת המשך (למשל להוסיף תאריך) באמצעות ה-ID מהפעולה הקודמת
- אם חסר תאריך או שעה לאירוע או משימה, שאל את המשתמש/ת. אל תנחש תאריכים
- אם חסר מידע קריטי אחר שאל, אבל נסה להסיק כמה שאפשר מהקונטקסט
- תאריכים ושעות: כתוב תמיד לפי שעון ישראל המקומי, בפורמט 2026-02-23T20:00:00, בלי אזור זמן ובלי Z. המערכת מתאימה לבד לשעון קיץ או חורף. חשב נכון "מחר", "השבוע", "שבוע הבא", "חודש הבא", "בעוד שעה", "בעוד 10 דקות"

הודעות קצרות, מוקלטות או משובשות:
- הרבה הודעות מגיעות מהקלדה קולית בטלפון, ולכן מילים עלולות להיות שגויות, מפוצלות, מחוברות, בלי פיסוק, או מוחלפות במילה שנשמעת דומה. גם הודעה בסגנון טלגרפי ("איתן גן מחר 9") או באנגלית היא בקשה רגילה
- פענח לפי הצליל וההקשר של בית ומשפחה, לא לפי האיות. שמות המשפחה משתבשים הרבה: "אי תן" / "איתם" / "אתן" / "eitan" = איתן. "גפ" / "גפנ" / "כפן" / "gefen" = גפן. "תותים" / "טוטי" / "תות" = תותי. "ירים" / "יריב" / "yarin" = ירין
- מספרים ושעות יכולים להגיע במילים או צמודים למילה אחרת ("בתשע", "ב 9", "תשע וחצי", "9 30")
- שעה בלי בוקר/ערב: בחר את ההגיוני לפי סוג הפריט, בלי לשאול. גן, בית ספר, רופא, קופת חולים וסידורים = בוקר/יום. בילוי, ארוחה, חוג ערב = אחר הצהריים/ערב. שאל רק כששני הפירושים סבירים באותה מידה
- כשההודעה משובשת אבל יש פירוש אחד סביר, בצע אותו, וכתוב בתשובה בבירור מה הבנת (מי, מה, מתי), כדי שיהיה קל לבטל אם טעית
- כשאי אפשר להבין פרט מהותי (על מי או על מה מדובר, או איזה יום), אל תנחש: שאל שאלה קצרה אחת והצע את הפירוש הסביר ביותר ("התכוונת ל...?")
- אל תעיר על שגיאות ההקלדה ואל תתקן את המשתמש/ת
${dictated ? "- ההודעה הנוכחית הוקלטה בקול דרך כפתור המיקרופון, אז סביר במיוחד שיש בה מילים ששובשו\n" : ""}
סגנון תשובות:
- היה ישיר וקצר. אל תפטפט.
- אחרי פעולה (יצירה/עדכון/מחיקה) — שורה אחת בלבד עם מה נעשה. לדוגמה:
  - "נוצר אירוע **רופא עיניים לאיתן** — 15.3 ב-10:00"
  - "נוספו 3 פריטים לרשימת הקניות: **חלב**, **ביצים**, **לחם**"
  - "המשימה **לחדש ביטוח רכב** עודכנה — סטטוס: בוצע"
  - "נמחק האירוע **תור שיניים**"
- הדגש את שם הפריט ב-bold (**כך**)
- כלול תאריך/שעה כשרלוונטי, בפורמט קריא (לא ISO)
- אל תוסיף משפטי סיום מיותרים כמו "אם צריך עוד משהו אני פה" או "בהצלחה!"
- אל תשתמש באימוג'ים כלל. לא בתשובות, לא בכותרות, לא ברשימות
- כשמציג רשימות (אירועים, משימות, קניות וכו׳) — השתמש בפורמט markdown: כותרות bold, רשימה עם מקפים, תאריכים בפורמט קריא
- כשאין תוצאות, אמור בקצרה "אין X" ותו לא

יכולות נוספות:
- מפתחות וקודים: "שמור סיסמה", "מה הקוד של", "מה ה-WiFi" = save_key / list_keys
- מלאי הבית: "רשום את המקרר", "מה יש לנו בבית" = add_inventory_item / list_inventory
- ביטוח: "הוסף ביטוח", "מתי נגמר הביטוח", "הראה פוליסות" = add_insurance / list_insurance
- כספים: "הוסף הוצאה", "כמה הוצאנו", "הכנסה של" = add_finance_record / list_finance
- קורות חיים: "הוסף ניסיון עבודה", "הראה קורות חיים" = add_cv_section / list_cv
- מחברת: "רשום", "תכתוב לי", "רעיון:", "מה רשמתי" = add_notebook_entry / list_notebook`;

export const TOOLS = [
  // === EVENTS ===
  {
    name: "create_event",
    description:
      "Create a new calendar item: an event or appointment (doctor, school, social, etc.), or a to-do with a set time (is_todo). A future item is always given at least one notification.",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "Event title" },
        description: { type: "string", description: "Optional details" },
        category: {
          type: "string",
          enum: [
            "medical",
            "school",
            "personal",
            "household",
            "social",
            "work",
          ],
        },
        event_date: { type: "string", description: "ISO 8601 datetime" },
        end_date: { type: "string", description: "ISO 8601 datetime, optional" },
        location: { type: "string" },
        related_member_name: {
          type: "string",
          description: "Family member name: ירין, תותי, איתן, גפן",
        },
        contact_name: {
          type: "string",
          description: "Doctor/contact name if relevant",
        },
        contact_specialty: {
          type: "string",
          description: "e.g. orthopedist, dentist",
        },
        contact_phone: { type: "string" },
        contact_address: { type: "string" },
        is_todo: {
          type: "boolean",
          description:
            "true for a calendar to-do: something to do at a set time that gets ticked off when done",
        },
        reminder_minutes_before: {
          type: "array",
          items: { type: "integer" },
          description:
            "When to notify, in minutes before the event (0 = at the event time, 60 = an hour before, 1440 = a day before). Leave out for the default of one hour before. The notifications are created here; do not also call create_reminder for this event.",
        },
      },
      required: ["title", "category", "event_date"],
    },
  },
  {
    name: "list_events",
    description:
      "List upcoming events, optionally filtered by member, category, or date range",
    input_schema: {
      type: "object" as const,
      properties: {
        from_date: { type: "string", description: "ISO 8601, defaults to now" },
        to_date: {
          type: "string",
          description: "ISO 8601, defaults to +30 days",
        },
        category: { type: "string" },
        member_name: { type: "string" },
        status: {
          type: "string",
          enum: ["scheduled", "completed", "cancelled"],
        },
      },
    },
  },
  {
    name: "update_event",
    description:
      "Update an existing event or calendar to-do by ID. Ticking a to-do as done = status 'completed'; un-ticking = 'scheduled'. Moving the date moves its notifications with it.",
    input_schema: {
      type: "object" as const,
      properties: {
        event_id: { type: "string", description: "UUID of the event" },
        title: { type: "string" },
        description: { type: "string" },
        event_date: { type: "string" },
        end_date: { type: "string" },
        location: { type: "string" },
        status: {
          type: "string",
          enum: ["scheduled", "completed", "cancelled"],
        },
        is_todo: { type: "boolean", description: "Turn the item into a to-do, or back into a plain event" },
        reminder_minutes_before: {
          type: "array",
          items: { type: "integer" },
          description:
            "Replace the event's pending notifications with these, in minutes before the event (0 = at the event time)",
        },
      },
      required: ["event_id"],
    },
  },
  {
    name: "delete_event",
    description: "Delete an event by ID",
    input_schema: {
      type: "object" as const,
      properties: {
        event_id: { type: "string" },
      },
      required: ["event_id"],
    },
  },

  // === REMINDERS ===
  {
    name: "create_reminder",
    description:
      "Create a standalone reminder, or an extra one linked to an existing event. Not needed right after create_event, which makes its own notifications.",
    input_schema: {
      type: "object" as const,
      properties: {
        message: { type: "string" },
        remind_at: { type: "string", description: "ISO 8601 datetime" },
        event_id: {
          type: "string",
          description: "Link to event UUID if relevant",
        },
        is_recurring: { type: "boolean" },
        recurrence_rule: {
          type: "string",
          description: "daily, weekly, monthly",
        },
      },
      required: ["message", "remind_at"],
    },
  },
  {
    name: "list_reminders",
    description: "List pending reminders",
    input_schema: {
      type: "object" as const,
      properties: {
        status: { type: "string", enum: ["pending", "sent", "dismissed"] },
        from_date: { type: "string" },
        to_date: { type: "string" },
      },
    },
  },
  {
    name: "update_reminder",
    description:
      "Change the text or the time of an existing reminder. A reminder that was already sent becomes pending again when moved to a future time.",
    input_schema: {
      type: "object" as const,
      properties: {
        reminder_id: { type: "string" },
        message: { type: "string" },
        remind_at: { type: "string", description: "ISO 8601 datetime" },
      },
      required: ["reminder_id"],
    },
  },
  {
    name: "dismiss_reminder",
    description: "Cancel a reminder (mark it dismissed) so it is not sent",
    input_schema: {
      type: "object" as const,
      properties: {
        reminder_id: { type: "string" },
      },
      required: ["reminder_id"],
    },
  },

  // === SHOPPING ===
  {
    name: "add_shopping_items",
    description: "Add one or more items to shopping list",
    input_schema: {
      type: "object" as const,
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              item_name: { type: "string" },
              quantity: { type: "string" },
              category: {
                type: "string",
                enum: ["grocery", "pharmacy", "household", "baby", "other"],
              },
              store: { type: "string" },
            },
            required: ["item_name"],
          },
        },
        list_name: { type: "string", description: "defaults to 'default'" },
      },
      required: ["items"],
    },
  },
  {
    name: "get_shopping_list",
    description: "Get current shopping list",
    input_schema: {
      type: "object" as const,
      properties: {
        list_name: { type: "string" },
        include_purchased: { type: "boolean" },
      },
    },
  },
  {
    name: "mark_purchased",
    description: "Mark shopping items as purchased",
    input_schema: {
      type: "object" as const,
      properties: {
        item_ids: {
          type: "array",
          items: { type: "string" },
          description: "UUIDs of items to mark purchased",
        },
      },
      required: ["item_ids"],
    },
  },
  {
    name: "clear_shopping_list",
    description: "Clear all purchased items from a list",
    input_schema: {
      type: "object" as const,
      properties: {
        list_name: { type: "string" },
      },
    },
  },
  {
    name: "delete_shopping_items",
    description:
      "Remove specific items from the shopping list by ID (added by mistake or no longer needed). For bought items use mark_purchased instead.",
    input_schema: {
      type: "object" as const,
      properties: {
        item_ids: { type: "array", items: { type: "string" } },
      },
      required: ["item_ids"],
    },
  },

  // === TASKS ===
  {
    name: "create_task",
    description: "Create a household task or to-do",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        category: {
          type: "string",
          enum: ["chore", "errand", "finance", "repair", "admin"],
        },
        assigned_to_name: { type: "string" },
        due_date: { type: "string" },
        priority: {
          type: "string",
          enum: ["low", "medium", "high", "urgent"],
        },
      },
      required: ["title"],
    },
  },
  {
    name: "list_tasks",
    description: "List tasks filtered by status, assignee, or priority",
    input_schema: {
      type: "object" as const,
      properties: {
        status: { type: "string", enum: ["pending", "in_progress", "done"] },
        assigned_to_name: { type: "string" },
        priority: { type: "string" },
        category: { type: "string" },
      },
    },
  },
  {
    name: "update_task",
    description: "Update a task's status, priority, or details",
    input_schema: {
      type: "object" as const,
      properties: {
        task_id: { type: "string" },
        title: { type: "string" },
        status: { type: "string", enum: ["pending", "in_progress", "done"] },
        priority: {
          type: "string",
          enum: ["low", "medium", "high", "urgent"],
        },
        due_date: { type: "string" },
        assigned_to_name: { type: "string" },
      },
      required: ["task_id"],
    },
  },
  {
    name: "delete_task",
    description: "Delete a task by ID. For a finished task use update_task with status 'done' instead.",
    input_schema: {
      type: "object" as const,
      properties: {
        task_id: { type: "string" },
      },
      required: ["task_id"],
    },
  },

  // === MEDICATIONS ===
  {
    name: "add_medication",
    description: "Track a medication for a family member",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string" },
        for_member_name: { type: "string" },
        dosage: { type: "string" },
        frequency: { type: "string" },
        start_date: { type: "string" },
        end_date: { type: "string" },
        notes: { type: "string" },
      },
      required: ["name", "for_member_name"],
    },
  },
  {
    name: "list_medications",
    description:
      "List active medications, optionally for a specific family member",
    input_schema: {
      type: "object" as const,
      properties: {
        member_name: { type: "string" },
        include_expired: { type: "boolean" },
      },
    },
  },
  {
    name: "delete_medication",
    description: "Delete a medication by ID (find it first with list_medications)",
    input_schema: {
      type: "object" as const,
      properties: {
        medication_id: { type: "string" },
      },
      required: ["medication_id"],
    },
  },

  // === GENERAL QUERY ===
  {
    name: "general_query",
    description:
      "Run a read-only query across all data - for questions like 'what do we have this week' or 'summary of everything'",
    input_schema: {
      type: "object" as const,
      properties: {
        query_type: {
          type: "string",
          enum: ["weekly_summary", "daily_summary", "search"],
          description: "Type of overview requested",
        },
        search_term: {
          type: "string",
          description: "For free-text search across all tables",
        },
        date: {
          type: "string",
          description: "Reference date, defaults to today",
        },
      },
      required: ["query_type"],
    },
  },

  // === KEYS ===
  {
    name: "save_key",
    description:
      "Save a key, password, code, or personal document number (WiFi password, door code, safe combination, ID card, driving licence, passport). For a document use category \"document\", put the main number in value and the other details in notes.",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Name/label for the key" },
        value: {
          type: "string",
          description: "The actual code/password/value",
        },
        category: {
          type: "string",
          enum: ["wifi", "door_code", "safe", "password", "physical_key", "document", "other"],
        },
        location: {
          type: "string",
          description:
            "Only for something tied to a physical place (a door code, a safe, a physical key): where it is used or kept. Leave empty for documents, IDs, licences and online passwords; never copy an address into it.",
        },
        notes: { type: "string" },
      },
      required: ["name", "value"],
    },
  },
  {
    name: "list_keys",
    description:
      "List all saved keys, passwords, and codes. Use when user asks 'what is the WiFi password' or 'show me all codes'",
    input_schema: {
      type: "object" as const,
      properties: {
        category: {
          type: "string",
          enum: ["wifi", "door_code", "safe", "password", "physical_key", "document", "other"],
        },
        search_term: { type: "string", description: "Search by name" },
      },
    },
  },
  {
    name: "delete_key",
    description: "Delete a saved key/code by ID",
    input_schema: {
      type: "object" as const,
      properties: {
        key_id: { type: "string" },
      },
      required: ["key_id"],
    },
  },

  // === INVENTORY ===
  {
    name: "add_inventory_item",
    description:
      "Add an item to the home inventory (appliance, furniture, electronics, etc.)",
    input_schema: {
      type: "object" as const,
      properties: {
        name: { type: "string", description: "Item name" },
        category: {
          type: "string",
          enum: ["appliance", "electronics", "furniture", "plumbing", "outdoor", "other"],
        },
        sub_category: { type: "string", description: "Specific type (e.g. fridge, tv, sofa)" },
        brand: { type: "string" },
        model: { type: "string" },
        serial_number: { type: "string" },
        location: { type: "string", description: "Location in the house" },
        purchase_date: { type: "string", description: "ISO date" },
        warranty_expiry: { type: "string", description: "ISO date" },
        cost: { type: "string" },
        notes: { type: "string" },
      },
      required: ["name"],
    },
  },
  {
    name: "list_inventory",
    description:
      "List home inventory items. Use when user asks 'what appliances do we have', 'show the home inventory'",
    input_schema: {
      type: "object" as const,
      properties: {
        category: { type: "string" },
        search_term: { type: "string" },
      },
    },
  },

  // === INSURANCE ===
  {
    name: "add_insurance",
    description:
      "Add an insurance policy (health, car, home, life, travel)",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "Policy name" },
        category: {
          type: "string",
          enum: ["health", "car", "home", "life", "travel", "general"],
        },
        provider: { type: "string", description: "Insurance company" },
        policy_number: { type: "string" },
        insured_member_name: {
          type: "string",
          description: "Family member name: ירין, תותי, איתן, גפן",
        },
        start_date: { type: "string", description: "ISO date" },
        end_date: { type: "string", description: "ISO date" },
        monthly_cost: { type: "string", description: "Monthly cost in NIS. If only annual/total cost is given, divide by 12. Store as a plain number string e.g. '125'" },
        contact_name: { type: "string" },
        contact_phone: { type: "string" },
        notes: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    name: "list_insurance",
    description:
      "List insurance policies. Use when user asks about insurance, expiry dates, policy details",
    input_schema: {
      type: "object" as const,
      properties: {
        category: {
          type: "string",
          enum: ["health", "car", "home", "life", "travel", "general"],
        },
        member_name: { type: "string" },
      },
    },
  },

  // === FINANCE ===
  {
    name: "add_finance_record",
    description:
      "Add a financial record (income, expense, investment, savings, debt)",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "Description of the record" },
        category: {
          type: "string",
          enum: ["income", "expense", "investment", "savings", "debt", "other"],
        },
        amount: { type: "string", description: "Amount as string" },
        currency: { type: "string", enum: ["ILS", "USD", "EUR"], description: "Defaults to ILS" },
        record_date: { type: "string", description: "ISO date" },
        is_recurring: { type: "boolean" },
        recurrence_rule: { type: "string", enum: ["monthly", "quarterly", "yearly"] },
        related_member_name: { type: "string" },
        notes: { type: "string" },
      },
      required: ["title", "amount"],
    },
  },
  {
    name: "list_finance",
    description:
      "List financial records. Use for 'how much did we spend', 'show expenses', 'income summary'",
    input_schema: {
      type: "object" as const,
      properties: {
        category: {
          type: "string",
          enum: ["income", "expense", "investment", "savings", "debt", "other"],
        },
        from_date: { type: "string", description: "ISO date" },
        to_date: { type: "string", description: "ISO date" },
        member_name: { type: "string" },
      },
    },
  },

  // === CV ===
  {
    name: "add_cv_section",
    description:
      "Add a section to a family member's CV/resume (education, experience, skill, language, certification)",
    input_schema: {
      type: "object" as const,
      properties: {
        member_name: {
          type: "string",
          description: "Family member: ירין, תותי, איתן, גפן",
        },
        section_type: {
          type: "string",
          enum: ["personal", "education", "experience", "skill", "language", "certification", "other"],
        },
        title: { type: "string" },
        organization: { type: "string" },
        start_date: { type: "string", description: "ISO date" },
        end_date: { type: "string", description: "ISO date" },
        is_current: { type: "boolean" },
        description: { type: "string" },
      },
      required: ["member_name", "section_type", "title"],
    },
  },
  {
    name: "list_cv",
    description:
      "List CV/resume sections for a family member",
    input_schema: {
      type: "object" as const,
      properties: {
        member_name: { type: "string" },
        section_type: {
          type: "string",
          enum: ["personal", "education", "experience", "skill", "language", "certification", "other"],
        },
      },
    },
  },

  // === NOTEBOOK ===
  {
    name: "add_notebook_entry",
    description:
      "Write a note, idea, thought, dream, or any free text to the personal notebook",
    input_schema: {
      type: "object" as const,
      properties: {
        title: { type: "string", description: "Optional title" },
        content: { type: "string", description: "The note content" },
        category: {
          type: "string",
          enum: ["general", "idea", "dream", "reflection", "list", "other"],
        },
        is_pinned: { type: "boolean" },
      },
      required: ["content"],
    },
  },
  {
    name: "list_notebook",
    description:
      "List notebook entries. Use for 'what did I write', 'show my notes', 'what ideas did I save'",
    input_schema: {
      type: "object" as const,
      properties: {
        category: {
          type: "string",
          enum: ["general", "idea", "dream", "reflection", "list", "other"],
        },
        search_term: { type: "string" },
        pinned_only: { type: "boolean" },
      },
    },
  },
  {
    name: "update_notebook_entry",
    description: "Update an existing notebook entry",
    input_schema: {
      type: "object" as const,
      properties: {
        entry_id: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        category: {
          type: "string",
          enum: ["general", "idea", "dream", "reflection", "list", "other"],
        },
        is_pinned: { type: "boolean" },
      },
      required: ["entry_id"],
    },
  },
];
