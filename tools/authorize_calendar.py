"""One-time desktop setup. Run via uv with the inline dependencies below."""
# /// script
# requires-python = ">=3.11"
# dependencies = ["google-auth-oauthlib==1.2.4", "google-api-python-client==2.194.0"]
# ///

import argparse
import json
import re
from pathlib import Path
from uuid import UUID

from google.auth.transport.requests import Request
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build

SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly"


def authorize(path, owner_id, calendar_id):
    owner_id = str(UUID(owner_id))
    if not re.fullmatch(r"[0-9a-f]{64}@group\.calendar\.google\.com", calendar_id):
        raise ValueError("Invalid shared calendar ID")
    desktop = json.loads(Path(path).read_text(encoding="utf-8"))["installed"]
    # Never let a downloaded file choose the OAuth endpoints.
    config = {
        "client_id": desktop["client_id"],
        "client_secret": desktop["client_secret"],
        "auth_uri": "https://accounts.google.com/o/oauth2/auth",
        "token_uri": "https://oauth2.googleapis.com/token",
        "redirect_uris": ["http://localhost"],
    }
    flow = InstalledAppFlow.from_client_config(
        {"installed": config}, [SCOPE], autogenerate_code_verifier=True
    )
    credentials = flow.run_local_server(
        host="127.0.0.1", port=0, timeout_seconds=600,
        open_browser=False, prompt="select_account consent", access_type="offline",
        authorization_prompt_message="Open in the studio Chrome profile only:\n{url}",
        success_message="Return to the calendar setup window to check read access.",
    )
    if not credentials.refresh_token or set(credentials.granted_scopes or []) != {SCOPE}:
        raise ValueError("Missing offline read-only consent")
    credentials.refresh(Request())
    # Confirm private event visibility. No booking details are downloaded or logged.
    service = build("calendar", "v3", credentials=credentials, cache_discovery=False)
    result = service.events().list(
        calendarId=calendar_id, maxResults=1, fields="accessRole"
    ).execute()
    if result.get("accessRole") not in {"reader", "writer", "owner"}:
        raise ValueError("Calendar details not accessible")
    return json.dumps({
        "calendar_id": calendar_id, "owner_id": owner_id,
        "client_id": config["client_id"], "client_secret": config["client_secret"],
        "refresh_token": credentials.refresh_token,
    }, separators=(",", ":"))


def main():
    import tkinter as tk
    from tkinter import filedialog, messagebox

    parser = argparse.ArgumentParser()
    parser.add_argument("--owner-id", required=True)
    parser.add_argument("--calendar-id", required=True)
    args = parser.parse_args()
    root = tk.Tk()
    root.withdraw()
    path = filedialog.askopenfilename(
        title="選擇 MomoHair 桌面應用程式的 Google 用戶端檔案", filetypes=[("JSON", "*.json")]
    )
    if not path:
        return
    try:
        secret = authorize(path, args.owner_id, args.calendar_id)
    except Exception:
        # OAuth exceptions may contain a full redirect URL or token response.
        messagebox.showerror("未切換日曆", "請檢查桌面用戶端檔案、帳號及 Google 日曆唯讀授權。")
        raise SystemExit(1) from None
    root.title("摸摸頭｜已驗證日曆讀取和續期")
    tk.Label(root, text="僅限 Render 的 GOOGLE_CALENDAR_OAUTH_JSON，請勿傳給他人。", padx=16, pady=12).pack()
    def copy_secret():
        root.clipboard_clear()
        root.clipboard_append(secret)
        button.configure(text="已複製，貼到 Render 後關閉此視窗")

    def clear_and_close():
        root.clipboard_clear()
        root.destroy()

    button = tk.Button(root, text="複製私人連線設定", command=copy_secret)
    button.pack(pady=12)
    tk.Button(root, text="已貼到 Render，清空剪貼簿並關閉", command=clear_and_close).pack(pady=8)
    root.deiconify()
    root.mainloop()


if __name__ == "__main__":
    main()
