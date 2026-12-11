import { createClient } from '@cyanstudios/sdk';
import { auth } from '@cyanstudios/sdk/auth';
import { storage } from '@cyanstudios/sdk/storage';
const cyan = createClient('http://localhost:8080');
auth.user(cyan);
storage.url(cyan, { collection: 'products', recordId: 1, field: 'image' });
