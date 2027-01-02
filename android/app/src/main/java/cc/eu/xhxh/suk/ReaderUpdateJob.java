package cc.eu.xhxh.suk;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Background work downloads and verifies only. Installation always starts from the reader UI. */
public final class ReaderUpdateJob extends JobService {
    @Override public boolean onStartJob(JobParameters params) {
        ReaderUpdates.get(this).background(() -> jobFinished(params, false));
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        ReaderUpdates.get(this).stopBackground();
        return false;
    }
}
