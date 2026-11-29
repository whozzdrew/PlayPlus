import { useNavigate } from 'react-router';
import { GuiaTvView } from '@/components/GuiaTvView';

export function LiveTvPage() {
  const navigate = useNavigate();
  return <GuiaTvView onExit={() => navigate(-1)} />;
}
