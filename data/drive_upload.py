"""Optional Google Drive upload helper for storing precomputed shards.

This script is intentionally optional. It uses Google Drive only for cold storage,
not for runtime queries, and does not retain PDFs or other transient content.
"""

import argparse
import os
from pathlib import Path

try:
    from google.oauth2 import service_account
    from googleapiclient.discovery import build
except ImportError:
    service_account = None
    build = None

SCOPES = ['https://www.googleapis.com/auth/drive.file']


def upload_shard(folder_id, shard_path, credentials_path):
    if not service_account or not build:
        raise ImportError('google-auth and google-api-python-client are required to upload shards.')
    credentials = service_account.Credentials.from_service_account_file(credentials_path, scopes=SCOPES)
    service = build('drive', 'v3', credentials=credentials)
    file_metadata = {
        'name': shard_path.name,
        'parents': [folder_id]
    }
    media = None
    try:
        from googleapiclient.http import MediaFileUpload
        media = MediaFileUpload(str(shard_path), resumable=True)
    except ImportError:
        raise ImportError('googleapiclient.http.MediaFileUpload is required for uploading files.')

    uploaded = service.files().create(body=file_metadata, media_body=media, fields='id,name').execute()
    return uploaded


def main():
    parser = argparse.ArgumentParser(description='Upload shard files to Google Drive for cold storage.')
    parser.add_argument('--folder-id', required=True, help='Google Drive folder ID to store shards')
    parser.add_argument('--shard-dir', required=True, help='Local shard directory')
    parser.add_argument('--credentials', required=True, help='Path to service account JSON credentials')
    args = parser.parse_args()

    shard_dir = Path(args.shard_dir)
    if not shard_dir.exists() or not shard_dir.is_dir():
        raise SystemExit(f'Shard directory not found: {shard_dir}')

    for shard_file in shard_dir.glob('*.json*'):
        print(f'Uploading {shard_file.name}...')
        result = upload_shard(args.folder_id, shard_file, args.credentials)
        print('Uploaded:', result)

if __name__ == '__main__':
    main()
